/** Administrator activity log. Entries name the administrator, action, target and outcome; never answers or passwords. */
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import type { AuditEntry } from "@bfsi/validation";
import type { AdminActor } from "./auth";

interface StoredAudit {
  _id: string;
  at: number;
  adminId: string;
  adminEmail: string;
  adminName: string;
  action: string;
  /** Usually a student ID, access code or administrator email. */
  target: string | null;
  studentId: string | null;
  outcome: "success" | "failure";
  details: string | null;
}
export const adminAudit = () => mongoose.connection.db!.collection<StoredAudit>("adminAuditLogs");
export async function initAudit() {
  await Promise.all([adminAudit().createIndex({ at: -1 }), adminAudit().createIndex({ studentId: 1, at: -1 })]);
}
export async function audit(actor: Pick<AdminActor, "id" | "email" | "name"> | null, action: string,
  options: { target?: string | null; studentId?: string | null; outcome?: "success" | "failure"; details?: string | null } = {}) {
  await adminAudit().insertOne({
    _id: randomUUID(), at: Date.now(), adminId: actor?.id ?? "anonymous", adminEmail: actor?.email ?? "unknown",
    adminName: actor?.name ?? "Unknown", action, target: options.target ?? options.studentId ?? null,
    studentId: options.studentId ?? null, outcome: options.outcome ?? "success", details: options.details ?? null,
  });
}
const view = (entry: StoredAudit): AuditEntry => ({
  id: entry._id, at: entry.at, adminEmail: entry.adminEmail, adminName: entry.adminName, action: entry.action,
  target: entry.target, outcome: entry.outcome,
  // Always text, even for an older entry stored with structured details.
  details: entry.details == null ? null : typeof entry.details === "string" ? entry.details : JSON.stringify(entry.details),
});
export async function auditPage(options: { before?: number; studentId?: string; limit?: number } = {}) {
  const entries = await adminAudit().find({
    ...(options.studentId ? { studentId: options.studentId } : {}),
    ...(options.before ? { at: { $lt: options.before } } : {}),
  }).sort({ at: -1 }).limit(Math.min(options.limit ?? 100, 200)).toArray();
  return entries.map(view);
}
