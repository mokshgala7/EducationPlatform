/**
 * Stage 2 and Stage 3 access codes. An administrator generates a code for one stage and one question set. The code
 * is valid for two hours, may be shared across devices, and lets each device and each student start one attempt.
 * Resuming an existing attempt never consumes another use. Every rule is checked on the server.
 */
import mongoose, { type ClientSession } from "mongoose";
import { createHash, randomInt } from "node:crypto";
import { z } from "zod";
import type { AccessCodeView, SetId } from "@bfsi/validation";
import { Student } from "../student";
import { ExamError } from "../assessment/store";

export const CODE_LIFETIME_MS = 2 * 60 * 60 * 1000;
// No 0/O, 1/I/L: codes are read aloud and typed from a projector.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export interface AccessCode {
  _id: string; // normalised code, e.g. "K7QM4XPZ"
  stage: 2 | 3;
  setId: SetId;
  createdAt: number;
  expiresAt: number;
  revokedAt?: number;
  createdBy: string;
  revokedBy?: string;
  uses: number;
}
export interface AccessCodeUse {
  _id: string; // code:studentId
  code: string;
  stage: 2 | 3;
  studentId: string;
  deviceHash: string;
  attemptId: string;
  at: number;
}
const db = () => mongoose.connection.db!;
export const accessCodes = () => db().collection<AccessCode>("accessCodes");
export const accessCodeUses = () => db().collection<AccessCodeUse>("accessCodeUses");

export async function initAccessCodes() {
  await Promise.all([
    accessCodes().createIndex({ stage: 1, createdAt: -1 }),
    accessCodeUses().createIndex({ code: 1, deviceHash: 1 }, { unique: true }),
    accessCodeUses().createIndex({ code: 1, at: 1 }),
  ]);
}

export const normaliseCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const formatCode = (code: string) => code.slice(0, 4) + "-" + code.slice(4);
export const codeInput = z.string().trim().min(4).max(20).transform(normaliseCode)
  .refine(code => /^[A-Z0-9]{8}$/.test(code), "Enter the 8-character assessment code.");
export const deviceInput = z.string().uuid();
export const hashDevice = (token: string) => createHash("sha256").update("device:" + token).digest("hex");

/**
 * One attempt per device: an attempt remembers the browser that started it (the hash of its device token) and, while
 * it is in progress, can only be opened from that browser. A second device holding a copy of the student's key is
 * refused. Refreshing keeps the same token, so the student continues with the same attempt and the same timer.
 * If the device is lost mid-stage, the student asks for a retry (administrator approval), which starts afresh.
 */
export const deviceHashOf = (token: string | undefined) =>
  token && deviceInput.safeParse(token).success ? hashDevice(token) : undefined;
export const otherDeviceMessage =
  "This assessment is already open on another device. Continue on the device and browser where you started it.";
/** True when an attempt bound to one device is requested from a different one (or without a device token). */
export const otherDevice = (bound: string | undefined, token: string | undefined) => !!bound && bound !== deviceHashOf(token);

export function codeStatus(code: Pick<AccessCode, "expiresAt" | "revokedAt">, now = Date.now()) {
  return code.revokedAt ? "revoked" as const : code.expiresAt <= now ? "expired" as const : "active" as const;
}

export async function generateCode(stage: 2 | 3, setId: SetId, actor: string) {
  for (let tries = 0; tries < 5; tries++) {
    const id = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
    const now = Date.now();
    const code: AccessCode = { _id: id, stage, setId, createdAt: now, expiresAt: now + CODE_LIFETIME_MS, createdBy: actor, uses: 0 };
    try {
      await accessCodes().insertOne(code);
      return code;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  }
  throw new ExamError(503, "Could not generate a unique code. Try again.");
}

export async function revokeCode(id: string, actor: string) {
  const code = await accessCodes().findOneAndUpdate(
    { _id: normaliseCode(id), revokedAt: { $exists: false } },
    { $set: { revokedAt: Date.now(), revokedBy: actor } },
    { returnDocument: "after" },
  );
  if (!code && !await accessCodes().findOne({ _id: normaliseCode(id) })) throw new ExamError(404, "Code not found.");
}

/** Checks a code before an attempt starts. Throws a student-readable error when it cannot be used. */
export async function checkCode(stage: 2 | 3, raw: string, session?: ClientSession) {
  const parsed = codeInput.safeParse(raw);
  if (!parsed.success) throw new ExamError(422, "Enter the 8-character assessment code.");
  const code = await accessCodes().findOne({ _id: parsed.data }, { session });
  if (!code || code.stage !== stage) throw new ExamError(404, `This is not a valid Stage ${stage} assessment code.`);
  const status = codeStatus(code);
  if (status === "revoked") throw new ExamError(410, "This assessment code has been withdrawn. Ask your administrator for a new code.");
  if (status === "expired") throw new ExamError(410, "This assessment code has expired. Ask your administrator for a new code.");
  return code;
}

/**
 * Records one use of a code inside the attempt-creation transaction. A device that already started an attempt with
 * this code for another student is refused. Browser device tokens are best effort: clearing storage or switching
 * browsers produces a new token.
 */
export async function claimCode(code: AccessCode, studentId: string, deviceToken: string | undefined, attemptId: string, session: ClientSession) {
  if (!deviceToken || !deviceInput.safeParse(deviceToken).success)
    throw new ExamError(400, "This browser could not be identified. Reload the page and try again.");
  const deviceHash = hashDevice(deviceToken);
  const taken = await accessCodeUses().findOne({ code: code._id, deviceHash }, { session });
  if (taken && taken.studentId !== studentId)
    throw new ExamError(409, "This device has already started an attempt with this code.");
  try {
    await accessCodeUses().insertOne(
      { _id: code._id + ":" + studentId, code: code._id, stage: code.stage, studentId, deviceHash, attemptId, at: Date.now() },
      { session },
    );
  } catch (error) {
    // A concurrent start by the same student is resolved by the caller, which returns the attempt that won.
    if ((error as { code?: number }).code === 11000 && !await accessCodeUses().findOne({ _id: code._id + ":" + studentId }))
      throw new ExamError(409, "This device has already started an attempt with this code.");
    throw error;
  }
  // No usage counter is written here: every attempt that starts with this code would update the same document and
  // simultaneous starts would conflict. The use records above are the count (see listCodes).
}

/** Administrator listing: every code with its status, usage and linked attempts. */
export async function listCodes(): Promise<AccessCodeView[]> {
  const codes = await accessCodes().find({}).sort({ createdAt: -1 }).limit(500).toArray();
  const uses = await accessCodeUses().find({ code: { $in: codes.map(c => c._id) } }).sort({ at: 1 }).toArray();
  const students = await Student.find({ _id: { $in: [...new Set(uses.map(u => u.studentId))].filter(id => mongoose.isValidObjectId(id)) } },
    "fullName rollNumber").lean();
  const now = Date.now();
  return codes.map(code => {
    const used = uses.filter(u => u.code === code._id);
    return {
    code: formatCode(code._id),
    stage: code.stage,
    setId: code.setId,
    createdAt: code.createdAt,
    expiresAt: code.expiresAt,
    revokedAt: code.revokedAt,
    status: codeStatus(code, now),
    uses: used.length,
    attempts: used.map(u => {
      const s = students.find(x => String(x._id) === u.studentId);
      return { studentId: u.studentId, fullName: s?.fullName ?? "Unknown", rollNumber: s?.rollNumber ?? "", attemptId: u.attemptId, startedAt: u.at };
    }),
  };
  });
}
