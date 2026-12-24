/**
 * Retry requests: a student whose stage was interrupted (closed browser, connection loss, camera or technical failure)
 * asks for another attempt; an administrator approves or rejects it. Nothing is approved automatically.
 *
 * On approval the original attempt is copied to `archivedAttempts` for audit, removed from the active collection, and
 * the student's final reports are invalidated. The replacement attempt reuses the original attempt ID, so attempts of
 * later stages stay linked, and the report is regenerated once the replacement is complete. In Stages 2 and 3 the
 * replacement uses a different question set from the one the student has already seen (chosen at approval).
 * Only one open (pending or approved-unused) request per student and stage can exist.
 */
import { randomInt, randomUUID } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import mongoose from "mongoose";
import { z } from "zod";
import type { RetryRequestView, SetId, StudentRetryView } from "@bfsi/validation";
import { attempts, cohortId, ExamError } from "./assessment/store";
import type { Attempt } from "./assessment/domain";
import { written, type WrittenAttempt } from "./stage3/store";
import { stage4Attempts, type Stage4Attempt } from "./stage4/store";
import { Student } from "./student";
import { enrolledStage1 } from "./eligibility";
import { createHash } from "node:crypto";
import { counts } from "./proctoring/store";
import { finalReports } from "./scoring/report";
import { audit } from "./admin/audit";
import type { AdminActor } from "./admin/auth";

export type RetryStage = 2 | 3 | 4;
interface StoredRetry {
  _id: string;
  studentId: string;
  stage: RetryStage;
  reason: string;
  approximateTime: string;
  details: string;
  status: "pending" | "approved" | "rejected" | "used";
  /** Present while the request is pending or approved and not yet used. */
  open?: true;
  requestedAt: number;
  previousAttempt: { attemptId: string; status: string; startedAt: number | null; submittedAt: number | null; setId: SetId | null };
  decidedAt?: number;
  decidedBy?: string;
  decisionNote?: string;
  usedAt?: number;
  /** Stages 2 and 3: the question set of the replacement attempt, always different from the interrupted one. */
  retrySetId?: SetId;
}
const otherSet = (seen: SetId | null): SetId | null => {
  if (!seen) return null;
  const others = (["A", "B", "C"] as SetId[]).filter(set => set !== seen);
  return others[randomInt(others.length)];
};
export const retryRequests = () => mongoose.connection.db!.collection<StoredRetry>("retryRequests");
export const archivedAttempts = () => mongoose.connection.db!.collection<{
  _id: string; stage: RetryStage; studentId: string; attemptId: string; retryId: string; archivedAt: number; attempt: unknown;
}>("archivedAttempts");

export async function initRetries() {
  await Promise.all([
    retryRequests().createIndex({ studentId: 1, stage: 1 }, { unique: true, partialFilterExpression: { open: true } }),
    retryRequests().createIndex({ status: 1, requestedAt: -1 }),
    archivedAttempts().createIndex({ studentId: 1 }),
  ]);
}

// ------------------------------------------------------------------ Current attempts
type AnyAttempt = (Attempt | WrittenAttempt | Stage4Attempt) & { _id: string };
export async function currentAttempt(studentId: string, stage: RetryStage): Promise<AnyAttempt | null> {
  const cohort = cohortId();
  if (stage === 2) return attempts().findOne({ studentId, cohort });
  const stage3 = (await written().find({ studentId, cohort }).sort({ startedAt: -1 }).limit(1).toArray())[0] ?? null;
  if (stage === 3) return stage3;
  const ids = [`prototype:${cohort}:${studentId}`, ...(stage3 ? [stage3._id] : [])];
  return (await stage4Attempts().find({ $or: [{ studentId }, { _id: { $in: ids } }] }).sort({ startedAt: -1 }).limit(1).toArray())[0] ?? null;
}
function attemptSummary(stage: RetryStage, a: AnyAttempt) {
  const submittedAt = stage === 2 ? (a as Attempt).submittedAt ?? null : (a as WrittenAttempt | Stage4Attempt).submittedAt ?? null;
  const status = submittedAt ? "submitted" : (a as { expiresAt?: number }).expiresAt && (a as { expiresAt: number }).expiresAt <= Date.now()
    ? "expired" : "in progress";
  return {
    attemptId: a._id, status, startedAt: (a as { startedAt?: number }).startedAt ?? null,
    submittedAt: typeof submittedAt === "number" ? submittedAt : submittedAt ? new Date(submittedAt).getTime() : null,
    setId: stage === 4 ? null : (a as Attempt | WrittenAttempt).setId as SetId,
  };
}

// ------------------------------------------------------------------ Student side
const requestSchema = z.object({
  stage: z.union([z.literal(2), z.literal(3), z.literal(4)]),
  reason: z.enum(["browser_closed", "internet", "camera", "technical", "other"]),
  approximateTime: z.string().trim().max(60).default(""),
  details: z.string().trim().max(1000).default(""),
}).strict();
export const retryReasons: Record<z.infer<typeof requestSchema>["reason"], string> = {
  browser_closed: "Assessment closed accidentally",
  internet: "Internet connection problem",
  camera: "Camera failure",
  technical: "Technical error",
  other: "Other",
};
const studentView = (r: StoredRetry): StudentRetryView => ({ stage: r.stage, status: r.status, requestedAt: r.requestedAt, decidedAt: r.decidedAt });

const express_json_guard: RequestHandler = (req, _res, next) => {
  if (typeof req.body !== "object" || req.body === null) throw new ExamError(422, "Invalid request.");
  next();
};
export function studentRetryRoutes() {
  const router = Router();
  router.use(rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: "draft-7", legacyHeaders: false,
    keyGenerator: req => "retry:" + (req.get("Idempotency-Key") ?? "anonymous") }), async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    const token = req.get("Idempotency-Key") ?? "";
    const student = token && await Student.findOne({
      ownerHash: createHash("sha256").update(token).digest("hex"), $or: [enrolledStage1, { prototypeSession: true }],
    }, "_id").lean();
    if (!student) throw new ExamError(403, "Complete registration first.");
    res.locals.studentId = String(student._id);
    next();
  });
  router.get("/", async (_req, res) => {
    const list = await retryRequests().find({ studentId: res.locals.studentId }).sort({ requestedAt: -1 }).limit(20).toArray();
    res.json(list.map(studentView));
  });
  router.post("/", express_json_guard, async (req, res) => {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) throw new ExamError(422, "Choose the affected stage and a reason.");
    const { stage, reason, approximateTime, details } = parsed.data;
    const studentId = res.locals.studentId as string;
    const previous = await currentAttempt(studentId, stage);
    if (!previous) throw new ExamError(409, `You have not started Stage ${stage}, so there is nothing to retry.`);
    const doc: StoredRetry = {
      _id: randomUUID(), studentId, stage, reason: retryReasons[reason], approximateTime, details, status: "pending", open: true,
      requestedAt: Date.now(), previousAttempt: attemptSummary(stage, previous),
    };
    try {
      await retryRequests().insertOne(doc);
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw new ExamError(409, `A retry request for Stage ${stage} is already open.`);
      throw error;
    }
    res.status(201).json(studentView(doc));
  });
  return router;
}

/** An approved, unused retry for this stage, if any. */
export async function retryGrant(studentId: string, stage: RetryStage) {
  const grant = await retryRequests().findOne({ studentId, stage, status: "approved", open: true });
  if (!grant) return null;
  // Requests approved before this rule have no retrySetId and keep the original set.
  return { id: grant._id, setId: grant.retrySetId ?? grant.previousAttempt.setId, attemptId: grant.previousAttempt.attemptId };
}
export async function useRetryGrant(id: string) {
  await retryRequests().updateOne({ _id: id, status: "approved" }, { $set: { status: "used", usedAt: Date.now() }, $unset: { open: "" } });
}

// ------------------------------------------------------------------ Administrator side
export async function retryViews(filter: { status?: StoredRetry["status"]; studentId?: string } = {}): Promise<RetryRequestView[]> {
  const list = await retryRequests().find({
    ...(filter.status ? { status: filter.status } : {}), ...(filter.studentId ? { studentId: filter.studentId } : {}),
  }).sort({ requestedAt: -1 }).limit(500).toArray();
  const students = await Student.find({ _id: { $in: [...new Set(list.map(r => r.studentId))].filter(mongoose.isValidObjectId) } }, "fullName").lean();
  const names = new Map(students.map(s => [String(s._id), s.fullName]));
  return Promise.all(list.map(async r => ({
    id: r._id, studentId: r.studentId, displayId: displayId(r.studentId), fullName: names.get(r.studentId) ?? "Removed candidate",
    stage: r.stage, reason: r.reason, approximateTime: r.approximateTime, details: r.details, status: r.status, requestedAt: r.requestedAt,
    previousAttempt: r.previousAttempt ? { attemptId: r.previousAttempt.attemptId, status: r.previousAttempt.status,
      startedAt: r.previousAttempt.startedAt, submittedAt: r.previousAttempt.submittedAt } : null,
    monitoring: await counts(r.studentId, r.stage).catch(() => null),
    decidedAt: r.decidedAt, decidedBy: r.decidedBy, decisionNote: r.decisionNote, usedAt: r.usedAt,
  })));
}
export const displayId = (studentId: string) => "BS-" + studentId.slice(-8).toUpperCase();

export async function decideRetry(id: string, approve: boolean, actor: AdminActor, note: string) {
  const request = await retryRequests().findOne({ _id: id });
  if (!request || request.status !== "pending") throw new ExamError(409, "This request has already been decided.");
  const now = Date.now();
  if (!approve) {
    await retryRequests().updateOne({ _id: id, status: "pending" }, {
      $set: { status: "rejected", decidedAt: now, decidedBy: actor.email, decisionNote: note }, $unset: { open: "" } });
    await audit(actor, "retry.rejected", { studentId: request.studentId, details: `Stage ${request.stage}` });
    return;
  }
  await mongoose.connection.transaction(async session => {
    const fresh = await retryRequests().findOne({ _id: id, status: "pending" }, { session });
    if (!fresh) throw new ExamError(409, "This request has already been decided.");
    const { studentId, stage } = fresh;
    const original = await currentAttempt(studentId, stage);
    if (original) {
      await archivedAttempts().insertOne({
        _id: randomUUID(), stage, studentId, attemptId: original._id, retryId: id, archivedAt: now, attempt: original,
      }, { session });
      const collection = stage === 2 ? attempts() : stage === 3 ? written() : stage4Attempts();
      await (collection as unknown as ReturnType<typeof attempts>).deleteOne({ _id: original._id }, { session });
    }
    await finalReports().deleteMany({ studentId }, { session });
    await Student.updateOne({ _id: studentId }, { $set: { [`screening.stage${stage}.status`]: "retry_approved" } }, { session });
    // A different set from the one already seen, so the retry is not a second look at the same questions.
    const seen = stage === 4 ? null : (original as { setId?: SetId } | null)?.setId ?? fresh.previousAttempt.setId;
    const retrySetId = otherSet(seen);
    await retryRequests().updateOne({ _id: id }, {
      $set: { status: "approved", decidedAt: now, decidedBy: actor.email, decisionNote: note,
        ...(retrySetId ? { retrySetId } : {}),
        ...(original ? { "previousAttempt.attemptId": original._id } : {}) },
    }, { session });
  });
  await audit(actor, "retry.approved", { studentId: request.studentId, details: `Stage ${request.stage}` });
}
