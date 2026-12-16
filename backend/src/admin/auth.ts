/**
 * Administrator accounts, roles and sessions for the BeyondSure admin portal.
 *
 * - Passwords are stored only as scrypt hashes (one-way, per-user random salt). Nothing reversible is kept.
 * - New accounts and password resets receive a one-time password that must be changed at the first sign-in.
 * - A sign-in returns a random session token; only its SHA-256 is stored. Sessions expire after 8 hours,
 *   or after 60 minutes without activity.
 * - Repeated wrong passwords lock the account for 15 minutes. Sign-in is also rate-limited per network address.
 * - The STAGE4_REVIEW_KEYS service key keeps working for scripts and automated tests (acting as a super admin);
 *   leave it unset in production if no script needs it.
 */
import { createHash, randomBytes, randomInt, randomUUID, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Request, RequestHandler } from "express";
import mongoose from "mongoose";
import { adminPermissions, type AdminPermission, type AdminRole } from "@bfsi/validation";
import { ExamError } from "../assessment/store";

const scrypt = promisify(scryptCb) as (password: string, salt: Buffer, keylen: number, options: object) => Promise<Buffer>;
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export interface AdminUser {
  _id: string;
  email: string;
  name: string;
  role: AdminRole;
  passwordHash: string;
  mustChangePassword: boolean;
  disabled: boolean;
  createdAt: number;
  createdBy: string;
  passwordChangedAt?: number;
  lastLoginAt?: number;
  failedLogins: number;
  lockedUntil?: number;
}
interface AdminSession {
  _id: string; // SHA-256 of the token
  adminId: string;
  createdAt: number;
  lastSeenAt: number;
  expiresAt: Date;
}
export interface AdminActor {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  mustChangePassword: boolean;
  /** True for the STAGE4_REVIEW_KEYS service key rather than a signed-in person. */
  service: boolean;
}

const db = () => mongoose.connection.db!;
export const adminUsers = () => db().collection<AdminUser>("adminUsers");
const sessions = () => db().collection<AdminSession>("adminSessions");

const SESSION_HOURS = 8;
const IDLE_MINUTES = 60;
const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

export async function initAdminAuth() {
  await Promise.all([
    adminUsers().createIndex({ email: 1 }, { unique: true }),
    sessions().createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    sessions().createIndex({ adminId: 1 }),
  ]);
}

// ------------------------------------------------------------------ Passwords
export const passwordRule = "Use at least 10 characters, including a letter and a number.";
export const validPassword = (password: string) =>
  password.length >= 10 && password.length <= 200 && /[A-Za-z]/.test(password) && /\d/.test(password);

const N = 16384, R = 8, P = 1, KEYLEN = 32;
export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, KEYLEN, { N, r: R, p: P, maxmem: 64 * 1024 * 1024 });
  return ["scrypt", N, R, P, salt.toString("base64"), hash.toString("base64")].join("$");
}
async function verifyPassword(password: string, stored: string) {
  const [kind, n, r, p, salt, hash] = stored.split("$");
  if (kind !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scrypt(password, Buffer.from(salt, "base64"), expected.length,
    { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return timingSafeEqual(expected, actual);
}
/** A readable one-time password: 4 groups of 4 from an unambiguous alphabet, always with letters and digits. */
export function oneTimePassword() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz", digits = "23456789", all = letters + digits;
  for (;;) {
    const raw = Array.from({ length: 16 }, () => all[randomInt(all.length)]).join("");
    if (/[A-Za-z]/.test(raw) && /\d/.test(raw)) return raw.match(/.{4}/g)!.join("-");
  }
}
export const normaliseAdminEmail = (email: string) => email.trim().toLowerCase();

/** Creates an administrator with a one-time password, which is returned once and never stored in readable form. */
export async function createAdmin(input: { email: string; name: string; role: AdminRole }, createdBy: string) {
  const password = oneTimePassword();
  const user: AdminUser = {
    _id: randomUUID(), email: normaliseAdminEmail(input.email), name: input.name.trim(), role: input.role,
    passwordHash: await hashPassword(password), mustChangePassword: true, disabled: false,
    createdAt: Date.now(), createdBy, failedLogins: 0,
  };
  try {
    await adminUsers().insertOne(user);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) throw new ExamError(409, "An administrator with this email already exists.");
    throw error;
  }
  return { user, password };
}
export async function resetAdminPassword(adminId: string) {
  const password = oneTimePassword();
  const result = await adminUsers().updateOne({ _id: adminId }, {
    $set: { passwordHash: await hashPassword(password), mustChangePassword: true, failedLogins: 0 },
    $unset: { lockedUntil: "" },
  });
  if (!result.matchedCount) throw new ExamError(404, "Administrator not found.");
  await sessions().deleteMany({ adminId });
  return password;
}

// ------------------------------------------------------------------ Sign-in and sessions
const actorOf = (user: AdminUser): AdminActor => ({
  id: user._id, email: user.email, name: user.name, role: user.role, mustChangePassword: user.mustChangePassword, service: false,
});
export async function signIn(email: string, password: string) {
  const user = await adminUsers().findOne({ email: normaliseAdminEmail(email) });
  const now = Date.now();
  const refused = new ExamError(401, "The email or password is incorrect.");
  if (!user) {
    await hashPassword(password); // similar timing whether or not the account exists
    throw refused;
  }
  if (user.lockedUntil && user.lockedUntil > now)
    throw new ExamError(429, "Too many incorrect attempts. Try again in 15 minutes.");
  if (!(await verifyPassword(password, user.passwordHash))) {
    const failed = (user.failedLogins ?? 0) + 1;
    await adminUsers().updateOne({ _id: user._id }, { $set: {
      failedLogins: failed >= LOCK_AFTER ? 0 : failed,
      ...(failed >= LOCK_AFTER ? { lockedUntil: now + LOCK_MINUTES * 60_000 } : {}),
    } });
    throw refused;
  }
  if (user.disabled) throw new ExamError(403, "This administrator account is disabled.");
  await adminUsers().updateOne({ _id: user._id }, { $set: { failedLogins: 0, lastLoginAt: now }, $unset: { lockedUntil: "" } });
  const token = randomBytes(32).toString("base64url");
  await sessions().insertOne({
    _id: sha256(token), adminId: user._id, createdAt: now, lastSeenAt: now, expiresAt: new Date(now + SESSION_HOURS * 3_600_000),
  });
  return { token, admin: actorOf(user) };
}
export async function signOut(token: string) {
  await sessions().deleteOne({ _id: sha256(token) });
}
/** Resolves a session token to its administrator, or null when missing, expired, idle or disabled. */
export async function actorForToken(token: string | undefined): Promise<AdminActor | null> {
  if (!token || token.length > 100) return null;
  const now = Date.now();
  const session = await sessions().findOne({ _id: sha256(token) });
  if (!session || session.expiresAt.getTime() <= now || session.lastSeenAt + IDLE_MINUTES * 60_000 <= now) {
    if (session) await sessions().deleteOne({ _id: session._id });
    return null;
  }
  const user = await adminUsers().findOne({ _id: session.adminId });
  if (!user || user.disabled) return null;
  if (now - session.lastSeenAt > 60_000) await sessions().updateOne({ _id: session._id }, { $set: { lastSeenAt: now } });
  return actorOf(user);
}
export async function changePassword(actor: AdminActor, current: string, next: string, token: string) {
  if (actor.service) throw new ExamError(403, "The service key has no password.");
  const user = await adminUsers().findOne({ _id: actor.id });
  if (!user || !(await verifyPassword(current, user.passwordHash))) throw new ExamError(401, "The current password is incorrect.");
  if (!validPassword(next)) throw new ExamError(422, passwordRule);
  if (current === next) throw new ExamError(422, "Choose a password different from the current one.");
  await adminUsers().updateOne({ _id: user._id }, {
    $set: { passwordHash: await hashPassword(next), mustChangePassword: false, passwordChangedAt: Date.now() },
  });
  // Other sessions of this administrator end; the current one continues.
  await sessions().deleteMany({ adminId: user._id, _id: { $ne: sha256(token) } });
}

// ------------------------------------------------------------------ Request guards
function serviceKeyActor(req: Request): AdminActor | null {
  const configured = (process.env.STAGE4_REVIEW_KEYS || process.env.STAGE4_REVIEW_KEY || "")
    .split(",").map(key => key.trim()).filter(Boolean);
  const supplied = req.get("Stage4-Review-Key");
  if (!supplied || !configured.length) return null;
  const digest = createHash("sha256").update(supplied).digest();
  const match = configured.some(key => timingSafeEqual(createHash("sha256").update(key).digest(), digest));
  return match ? { id: "service:" + sha256(supplied).slice(0, 12), email: "service key", name: "Service key", role: "super_admin",
    mustChangePassword: false, service: true } : null;
}
export const bearer = (req: Request) => /^Bearer (\S+)$/.exec(req.get("Authorization") ?? "")?.[1];

/** Requires a signed-in administrator (or the service key). Accounts with a one-time password may only change it. */
export const requireAdmin: RequestHandler = async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const actor = serviceKeyActor(req) ?? await actorForToken(bearer(req));
  if (!actor) throw new ExamError(401, "Sign in to the admin portal.");
  if (actor.mustChangePassword) throw new ExamError(403, "Change your one-time password to continue.");
  res.locals.actor = actor;
  next();
};
export const can = (actor: AdminActor, permission: AdminPermission) => adminPermissions[actor.role].includes(permission);
export const allow = (permission: AdminPermission): RequestHandler => (_req, res, next) => {
  if (!can(res.locals.actor as AdminActor, permission))
    throw new ExamError(403, "Your administrator role does not allow this action.");
  next();
};
