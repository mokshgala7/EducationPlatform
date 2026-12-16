import mongoose from "mongoose";
import { createHash, randomUUID } from "node:crypto";
import {
  proctoringNoticeVersion,
  type AdminActivity, type AdminProctoring, type AdminStageProctoring,
  type ProctoredStage, type ProctoringCounts, type ProctoringEventInput, type ProctoringStatus,
  zeroCounts,
} from "@bfsi/validation";
import { attempts, ExamError } from "../assessment/store";
import { written } from "../stage3/store";
import { stage4Attempts } from "../stage4/store";
import { Student } from "../student";
import { proctoringSettings } from "./config";

/*
 * Proctoring stores only consent and activity events (tab switches, window focus loss, camera interruptions,
 * reloads). The camera feed is a live preview in the student's browser and is never received or stored here.
 */
interface Consent { _id: string; studentId: string; stage: ProctoredStage; noticeVersion: string; consentAt: number }
interface StoredEvent {
  _id: string;
  studentId: string;
  stage: ProctoredStage;
  attemptId: string;
  kind: ProctoringEventInput["kind"];
  cause?: string;
  startedAt: number;
  endedAt?: number;
  durationMs?: number;
  receivedAt: number;
}
interface Audit { _id: string; at: number; studentId: string; events: number; actor: string }

const db = () => mongoose.connection.db!;
const consents = () => db().collection<Consent>("proctoringConsents");
export const proctoringEvents = () => db().collection<StoredEvent>("proctoringEvents");
const audits = () => db().collection<Audit>("proctoringAudit");

let ready: Promise<void> | undefined;
export function initProctoring() {
  ready ??= (async () => {
    await Promise.all([
      proctoringEvents().createIndex({ studentId: 1, stage: 1, startedAt: 1 }),
      proctoringEvents().createIndex({ receivedAt: 1 }),
      consents().createIndex({ studentId: 1 }),
    ]);
  })().catch(error => {
    ready = undefined;
    throw error;
  });
  return ready;
}

const consentId = (studentId: string, stage: ProctoredStage) => `${studentId}:${stage}`;

/** Ownership and timing of the stage attempt an event belongs to. */
async function attemptWindow(studentId: string, stage: ProctoredStage, attemptId: string) {
  const now = Date.now();
  if (stage === 2) {
    const a = await attempts().findOne({ _id: attemptId, studentId }, { projection: { startedAt: 1, expiresAt: 1, submittedAt: 1, status: 1 } });
    if (!a) return null;
    return { startedAt: a.startedAt, endedAt: a.status === "submitted" ? (a.submittedAt ?? a.expiresAt) : a.expiresAt <= now ? a.expiresAt : null };
  }
  if (stage === 3) {
    const a = await written().findOne({ _id: attemptId, studentId }, { projection: { startedAt: 1, expiresAt: 1, submittedAt: 1 } });
    if (!a) return null;
    return { startedAt: a.startedAt, endedAt: a.submittedAt ?? (a.expiresAt <= now ? a.expiresAt : null) };
  }
  const a = await stage4Attempts().findOne({ _id: attemptId, studentId }, { projection: { startedAt: 1, submittedAt: 1 } });
  if (!a) return null;
  // Stage 4 advances through timed sections; it is open until the final section is submitted.
  return { startedAt: a.startedAt, endedAt: a.submittedAt ?? null };
}

/** Counts events by kind; an absence is a window blur only when the tab itself stayed visible. */
export function tally(events: Pick<StoredEvent, "kind" | "cause" | "durationMs">[]): ProctoringCounts {
  const result = { ...zeroCounts };
  for (const e of events) {
    if (e.kind === "away") {
      if (e.cause === "window_blur") result.windowBlurs++;
      else result.tabSwitches++;
      result.awayMs += e.durationMs ?? 0;
    } else if (e.kind === "camera") result.cameraInterruptions++;
    else if (e.kind === "fullscreen") result.fullscreenExits++;
  }
  return result;
}
export async function counts(studentId: string, stage?: ProctoredStage, attemptId?: string): Promise<ProctoringCounts> {
  const rows = await proctoringEvents().find(
    { studentId, ...(stage ? { stage } : {}), ...(attemptId ? { attemptId } : {}), kind: { $in: ["away", "camera", "fullscreen"] } },
    { projection: { kind: 1, cause: 1, durationMs: 1 } },
  ).toArray();
  return tally(rows);
}

export async function proctoringStatus(studentId: string, stage: ProctoredStage, attemptId?: string): Promise<ProctoringStatus> {
  await initProctoring();
  const consent = await consents().findOne({ _id: consentId(studentId, stage), noticeVersion: proctoringNoticeVersion });
  const [stageCounts, totals] = await Promise.all([counts(studentId, stage, attemptId), counts(studentId)]);
  return { policy: proctoringSettings(), noticeVersion: proctoringNoticeVersion, consent: !!consent, counts: stageCounts, totals, serverNow: Date.now() };
}

export async function recordConsent(studentId: string, stage: ProctoredStage, noticeVersion: string) {
  await initProctoring();
  if (noticeVersion !== proctoringNoticeVersion) throw new ExamError(409, "The camera notice changed. Reload the page and read it again.");
  await consents().updateOne(
    { _id: consentId(studentId, stage) },
    { $set: { studentId, stage, noticeVersion, consentAt: Date.now() } },
    { upsert: true },
  );
}

/**
 * Records activity events idempotently. Each event carries a client UUID; the start and end of the same
 * absence share that ID, so retries, refreshes and duplicate browser signals never count twice.
 */
export async function recordEvents(studentId: string, sentAt: number, events: ProctoringEventInput[]) {
  await initProctoring();
  const now = Date.now();
  // Correct the student's clock using the batch send time; large skews would otherwise distort timestamps.
  const skew = Math.abs(now - sentAt) > 2_000 ? now - sentAt : 0;
  const windows = new Map<string, Awaited<ReturnType<typeof attemptWindow>>>();
  const touched = new Map<ProctoredStage, string>();
  for (const e of events) {
    const key = `${e.stage}:${e.attemptId}`;
    if (!windows.has(key)) windows.set(key, await attemptWindow(studentId, e.stage, e.attemptId));
    const window = windows.get(key);
    if (!window) continue;
    const startedAt = Math.min(Math.max(e.startedAt + skew, window.startedAt - 5 * 60_000), now);
    if (startedAt > (window.endedAt ?? now) + 60 * 60_000) continue;
    const _id = `${studentId}:${e.id}`;
    touched.set(e.stage, e.attemptId);
    await proctoringEvents().updateOne(
      { _id },
      { $setOnInsert: { studentId, stage: e.stage, attemptId: e.attemptId, kind: e.kind, ...(e.cause ? { cause: e.cause } : {}), startedAt, receivedAt: now } },
      { upsert: true },
    );
    if (e.endedAt !== undefined) {
      const stored = await proctoringEvents().findOne({ _id }, { projection: { startedAt: 1 } });
      if (!stored) continue;
      const endedAt = Math.min(Math.max(e.endedAt + skew, stored.startedAt), now, stored.startedAt + 4 * 60 * 60_000);
      await proctoringEvents().updateOne(
        { _id, endedAt: { $exists: false } },
        // The cause may be refined when the absence ends (a blur that turned out to be a tab switch).
        { $set: { endedAt, durationMs: endedAt - stored.startedAt, ...(e.cause ? { cause: e.cause } : {}) } },
      );
    }
  }
  const result: Partial<Record<ProctoredStage, ProctoringCounts>> = {};
  for (const [stage, attemptId] of touched) result[stage] = await counts(studentId, stage, attemptId);
  return { counts: result, totals: await counts(studentId) };
}

/** Activity logs older than the retention period are deleted. */
export async function sweepProctoring() {
  await initProctoring();
  const cutoff = Date.now() - proctoringSettings().logRetentionDays * 86_400_000;
  await proctoringEvents().deleteMany({ receivedAt: { $lt: cutoff } });
}

export async function adminProctoring(studentId: string): Promise<AdminProctoring> {
  await initProctoring();
  const student = await Student.findById(studentId, "fullName rollNumber").lean().catch(() => null);
  if (!student) throw new ExamError(404, "Student unavailable.");
  const [events, consentRows, deletions] = await Promise.all([
    proctoringEvents().find({ studentId }).sort({ startedAt: 1 }).toArray(),
    consents().find({ studentId }).toArray(),
    audits().find({ studentId }).sort({ at: -1 }).toArray(),
  ]);
  const stages: AdminStageProctoring[] = ([2, 3, 4] as const).map(stage => {
    const stageEvents = events.filter(e => e.stage === stage);
    const camera = stageEvents.filter(e => e.kind === "camera");
    return {
      stage,
      attemptIds: [...new Set(stageEvents.map(e => e.attemptId))],
      consentAt: consentRows.find(c => c.stage === stage)?.consentAt ?? null,
      counts: tally(stageEvents),
      cameraOffMs: camera.reduce((s, e) => s + (e.durationMs ?? 0), 0),
    };
  });
  const activity: AdminActivity[] = [
    ...consentRows.map(c => ({ at: c.consentAt, stage: c.stage, kind: "consent" as const, cause: null, durationMs: null, open: false })),
    ...events.map(e => ({ at: e.startedAt, stage: e.stage, kind: e.kind, cause: e.cause ?? null, durationMs: e.durationMs ?? null, open: e.endedAt === undefined })),
  ].sort((a, b) => a.at - b.at);
  const limit = 1000;
  const sum = (key: keyof ProctoringCounts) => stages.reduce((s, x) => s + x.counts[key], 0);
  return {
    studentId,
    fullName: student.fullName,
    rollNumber: student.rollNumber,
    stages,
    totals: {
      tabSwitches: sum("tabSwitches"), windowBlurs: sum("windowBlurs"), fullscreenExits: sum("fullscreenExits"),
      awayMs: sum("awayMs"), cameraInterruptions: sum("cameraInterruptions"),
      cameraOffMs: stages.reduce((s, x) => s + x.cameraOffMs, 0),
    },
    activity: activity.slice(0, limit),
    activityTruncated: activity.length > limit,
    retention: { logDays: proctoringSettings().logRetentionDays },
    deletions: deletions.map(d => ({ at: d.at, events: d.events })),
  };
}

/** Authorised deletion of a student's activity logs, with an audit entry. Consent records are kept as a record of the notice. */
export async function deleteProctoring(studentId: string, actorKey: string) {
  await initProctoring();
  if (!(await Student.exists({ _id: studentId }).catch(() => null))) throw new ExamError(404, "Student unavailable.");
  const events = (await proctoringEvents().deleteMany({ studentId })).deletedCount;
  await audits().insertOne({
    _id: randomUUID(), at: Date.now(), studentId, events,
    actor: createHash("sha256").update(actorKey).digest("hex").slice(0, 12),
  });
  return { events };
}
