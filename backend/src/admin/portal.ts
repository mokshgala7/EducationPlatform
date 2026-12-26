import { syntheticProfiles } from "./synthetic";
/** Data for the BeyondSure admin portal: candidate list, dashboard, candidate profile and permanent deletion. */
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import type {
  CandidateDetail, CandidatePage, CandidateQuery, CandidateRow, CandidateStatus, PortalDashboard, ProctoringCounts, SetId,
  Stage4ResponseRow, StageState,
} from "@bfsi/validation";
import { bestClasses, stage4Sections } from "@bfsi/validation";
import { Student } from "../student";
import { attempts, bankFor, cohortId, ExamError } from "../assessment/store";
import { itemResults } from "../assessment/domain";
import { written } from "../stage3/store";
import { stage4Attempts, type Stage4Attempt } from "../stage4/store";
import type { Attempt } from "../assessment/domain";
import { evaluationView } from "../stage3/evaluation";
import { finalReports, reportStates, requireConfig } from "../scoring/report";
import { adminProctoring, proctoringEvents, tally } from "../proctoring/store";
import { accessCodeUses } from "../access/codes";
import { archivedAttempts, currentAttempt, displayId, retryRequests, retryViews } from "../retries";
import { audit, auditPage } from "./audit";
import { resultEmailStatus } from "../mail/results";
import { deleteCourseRecord } from "./course";
import type { AdminActor } from "./auth";

const QUADRANTS = ["PLUS_PLUS", "PLUS_MINUS", "MINUS_PLUS", "MINUS_MINUS"] as const;

interface Loaded {
  rows: CandidateRow[];
  configVersion: string;
}
/** Builds every candidate row from the stored records (registration, attempts, reports, activity and retries). */
async function loadRows(includeTests = false): Promise<Loaded> {
  const cfg = requireConfig();
  const cohort = cohortId();
  const students = await Student.find({}, "fullName registration screening prototypeSession createdAt").lean();
  const ids = students.map(s => String(s._id));
  const [states, s2, s3, s4, pending, events] = await Promise.all([
    reportStates(ids),
    attempts().find({ cohort }, { projection: { studentId: 1, status: 1, startedAt: 1 } }).toArray(),
    written().find({ cohort }, { projection: { studentId: 1, submittedAt: 1, startedAt: 1, "evaluation.status": 1 } }).sort({ startedAt: 1 }).toArray(),
    stage4Attempts().find({}, { projection: { studentId: 1, submittedAt: 1, startedAt: 1 } }).sort({ startedAt: 1 }).toArray(),
    retryRequests().find({ status: "pending" }, { projection: { studentId: 1 } }).toArray(),
    proctoringEvents().aggregate<{ _id: { s: string; k: string; c: string | null }; n: number }>([
      { $group: { _id: { s: "$studentId", k: "$kind", c: { $ifNull: ["$cause", null] } }, n: { $sum: 1 } } },
    ]).toArray(),
  ]);
  const stage2 = new Map(s2.map(a => [a.studentId, a]));
  const stage3 = new Map(s3.map(a => [a.studentId, a]));
  const owner = new Map(s3.map(a => [a._id, a.studentId]));
  const stage4 = new Map<string, (typeof s4)[number]>();
  for (const a of s4) {
    const id = a.studentId ?? (a._id.startsWith("prototype:") ? a._id.split(":").pop()! : owner.get(a._id));
    if (id) stage4.set(id, a);
  }
  const retry = new Set(pending.map(r => r.studentId));
  const activity = new Map<string, { tab: number; fullscreen: number }>();
  for (const { _id, n } of events) {
    const entry = activity.get(_id.s) ?? { tab: 0, fullscreen: 0 };
    if (_id.k === "away" && _id.c !== "window_blur") entry.tab += n;
    if (_id.k === "fullscreen") entry.fullscreen += n;
    activity.set(_id.s, entry);
  }
  const rows = students.map((s): CandidateRow => {
    const id = String(s._id);
    const state = states.get(id)!;
    const screening = (s.screening ?? {}) as Record<string, { status?: string } | undefined>;
    const approved = (n: number) => screening[`stage${n}`]?.status === "retry_approved";
    const a2 = stage2.get(id), a3 = stage3.get(id), a4 = stage4.get(id);
    const stages = {
      stage1: Boolean(s.registration?.email || s.screening?.stage1?.submittedAt),
      stage2: (!a2 ? (approved(2) ? "retry_approved" : "not_started") : a2.status === "submitted" ? "submitted" : "in_progress") as StageState,
      stage3: (!a3 ? (approved(3) ? "retry_approved" : "not_started") : a3.evaluation?.status === "evaluated" ? "evaluated"
        : a3.submittedAt ? "submitted" : "in_progress") as StageState,
      stage4: (!a4 ? (approved(4) ? "retry_approved" : "not_started") : a4.submittedAt ? "submitted" : "in_progress") as StageState,
    };
    const report = state.report;
    const status: CandidateStatus = retry.has(id) ? "retry_requested"
      : report ? "completed"
        : state.status === "AWAITING_STAGE3_EVALUATION" ? "pending_evaluation"
          : a2 || a3 || a4 ? "incomplete" : "registered";
    const reg = s.registration;
    return {
      studentId: id, displayId: displayId(id), fullName: s.fullName, email: reg?.email ?? null, city: reg?.city ?? null,
      registeredAt: s.createdAt ? new Date(s.createdAt).getTime() : null, prototype: s.prototypeSession === true,
      stages, status, reportStatus: state.status, combined: report?.combined?.display ?? null,
      topClass: report ? bestClasses(report.categories)?.names.join(" / ") ?? null : null,
      quadrant: report?.classification.indicativeQuadrant ?? null, classification: report?.classification.status ?? null,
      boundary: report?.classification.boundary ?? false,
      tabSwitches: activity.get(id)?.tab ?? 0, fullscreenExits: activity.get(id)?.fullscreen ?? 0, retryPending: retry.has(id),
    };
  });
  if (includeTests) rows.push(...(await syntheticProfiles()).map(d => d.row));
  rows.sort((a, b) => (b.registeredAt ?? 0) - (a.registeredAt ?? 0));
  return { rows, configVersion: cfg.meta.configVersion };
}

function matches(row: CandidateRow, query: CandidateQuery) {
  const q = query.q?.trim().toLowerCase();
  if (q && ![row.fullName, row.email ?? "", row.displayId, row.studentId].some(v => v.toLowerCase().includes(q))) return false;
  if (query.status && query.status !== "all" && row.status !== query.status) return false;
  const c = query.classification;
  if (c && c !== "all") {
    if (c === "INSUFFICIENT" ? row.reportStatus !== "NOT_CLASSIFIED_INSUFFICIENT"
      : c === "BOUNDARY" ? !row.boundary : row.reportStatus !== c) return false;
  }
  const day = (value?: string) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + "T00:00:00+05:30") : null;
  const from = day(query.from), to = day(query.to);
  if (from !== null && (row.registeredAt ?? 0) < from) return false;
  if (to !== null && (row.registeredAt ?? 0) >= to + 86_400_000) return false;
  return true;
}
export async function candidatePage(query: CandidateQuery): Promise<CandidatePage> {
  const { rows } = await loadRows(query.includeTests);
  const filtered = rows.filter(row => matches(row, query));
  if (query.sort === "score_asc" || query.sort === "score_desc") {
    // Candidates without a final score stay at the end in both directions.
    const direction = query.sort === "score_asc" ? 1 : -1;
    const score = (row: CandidateRow) => row.combined === null ? null : Number(row.combined);
    filtered.sort((a, b) => {
      const x = score(a), y = score(b);
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
      return (x - y) * direction;
    });
  }
  const pageSize = Math.min(Math.max(query.pageSize ?? 25, 5), 100);
  const page = Math.max(1, Math.min(query.page ?? 1, Math.max(1, Math.ceil(filtered.length / pageSize))));
  return { rows: filtered.slice((page - 1) * pageSize, page * pageSize), total: filtered.length, page, pageSize };
}
export async function portalDashboard(includeTests = false): Promise<PortalDashboard> {
  const { rows, configVersion } = await loadRows(includeTests);
  const tests = rows.filter(r => r.testStudent);
  const quadrants = Object.fromEntries(QUADRANTS.map(q => [q, rows.filter(r => r.reportStatus === q).length])) as PortalDashboard["quadrants"];
  const done = (state: StageState) => state === "submitted" || state === "evaluated";
  return {
    configVersion,
    metrics: {
      registered: rows.filter(r => r.stages.stage1).length,
      classified: rows.filter(r => r.status === "completed").length,
      pendingStage3: rows.filter(r => r.reportStatus === "AWAITING_STAGE3_EVALUATION").length,
      pendingRetries: await retryRequests().countDocuments({ status: "pending" }),
    },
    quadrants,
    queues: {
      insufficient: rows.filter(r => r.reportStatus === "NOT_CLASSIFIED_INSUFFICIENT").length,
      awaitingEvaluation: rows.filter(r => r.reportStatus === "AWAITING_STAGE3_EVALUATION").length,
      incomplete: rows.filter(r => r.status === "incomplete").length,
      boundary: rows.filter(r => r.boundary).length,
    },
    progress: {
      stage1: rows.filter(r => r.stages.stage1).length,
      stage2: rows.filter(r => done(r.stages.stage2)).length,
      stage3: rows.filter(r => done(r.stages.stage3)).length,
      stage4: rows.filter(r => done(r.stages.stage4)).length,
      total: rows.length,
    },
    testCount: tests.length,
    recent: [...rows.filter(r => !r.testStudent).slice(0, 6), ...tests],
  };
}

// ------------------------------------------------------------------ Candidate profile
export async function resolveStudent(idOrDisplay: string) {
  if (mongoose.isValidObjectId(idOrDisplay) && await Student.exists({ _id: idOrDisplay })) return idOrDisplay;
  throw new ExamError(404, "Candidate not found.");
}
export async function candidateDetail(studentId: string): Promise<CandidateDetail> {
  const student = await Student.findById(studentId).lean();
  if (!student) throw new ExamError(404, "Candidate not found.");
  const { rows } = await loadRows();
  const row = rows.find(r => r.studentId === studentId)!;
  const [a2, a3, a4] = await Promise.all([currentAttempt(studentId, 2), currentAttempt(studentId, 3), currentAttempt(studentId, 4)]);
  const s2 = a2 as Attempt | null;
  const stage2 = s2 ? itemResults(s2, await bankFor(s2.bankVersion, s2.setId)) : null;
  const stage3 = a3 && (a3 as { submittedAt?: number }).submittedAt ? await evaluationView(a3._id) : null;
  const s4 = a4 as Stage4Attempt | null;
  const stage4: Stage4ResponseRow[] = s4 ? s4.bank.flatMap((questions, i) => questions.map(q => ({
    section: stage4Sections[i]?.name ?? `Part ${i + 1}`, questionId: q.id, text: q.text,
    answer: q.options.find(o => o.id === s4.answers[q.id]?.optionId)?.text ?? null,
  }))) : [];
  const reg = student.registration ?? {};
  const q = student.academicQualifications;
  const registration: CandidateDetail["registration"] = {
    "Full name": student.fullName, "Date of birth": reg.dateOfBirth ?? null, Age: reg.age ?? null, Gender: reg.gender ?? null,
    Email: reg.email ?? null, Mobile: reg.mobile ?? null, City: reg.city ?? null, State: reg.state ?? null,
    "College / university": reg.institution ?? student.college ?? null,
    Degree: reg.degree === "Other" ? reg.degreeOther ?? "Other" : reg.degree ?? null, Specialisation: reg.specialisation ?? null,
    "Graduation year": reg.graduationYear ?? null, "Current status": reg.currentStatus ?? null, "Roll number": student.rollNumber,
    "Class 10 %": q?.class10Percentage ?? null, "Class 12 %": q?.class12Percentage ?? null,
  };
  const state = (await reportStates([studentId])).get(studentId)!;
  const attemptRows: CandidateDetail["attempts"] = [];
  for (const [stage, a] of [[2, a2], [3, a3], [4, a4]] as const) if (a) {
    const submitted = (a as { submittedAt?: number }).submittedAt ?? null;
    attemptRows.push({ stage, attemptId: a._id, startedAt: (a as { startedAt?: number }).startedAt ?? null,
      submittedAt: submitted, status: submitted || (a as { status?: string }).status === "submitted" ? "submitted" : "in progress" });
  }
  return {
    row, registration,
    sets: { stage2: (s2?.setId ?? null) as SetId | null, stage3: ((a3 as { setId?: SetId } | null)?.setId ?? null) },
    attempts: attemptRows, stage2, stage3, stage4, report: state.report, reportStatus: state.status,
    proctoring: await adminProctoring(studentId),
    retries: await retryViews({ studentId }),
    activity: await auditPage({ studentId, limit: 100 }),
    resultEmail: await resultEmailStatus(studentId),
  };
}

// ------------------------------------------------------------------ Permanent deletion
const markers = () => mongoose.connection.db!.collection("deletionAuditMarkers");
export type DeletionScope = "all" | 2 | 3 | 4;

/** Removes assessment records for the chosen stages (or the whole candidate) in one transaction. */
export async function deleteCandidateData(studentId: string, scope: DeletionScope, removeCandidate: boolean, actor: AdminActor) {
  const action = removeCandidate ? "candidate.removed" : "responses.deleted";
  const stages = removeCandidate || scope === "all" ? [2, 3, 4] : [scope];
  const removed: Record<string, number> = {};
  const count = (name: string, n: number) => { removed[name] = (removed[name] ?? 0) + n; };
  try {
    await mongoose.connection.transaction(async session => {
      const stage3Ids = (await written().find({ studentId }, { session, projection: { _id: 1 } }).toArray()).map(a => a._id);
      if (stages.includes(2)) count("stage2Attempts", (await attempts().deleteMany({ studentId }, { session })).deletedCount);
      if (stages.includes(3)) count("stage3Attempts", (await written().deleteMany({ studentId }, { session })).deletedCount);
      if (stages.includes(4)) count("stage4Attempts", (await stage4Attempts().deleteMany({
        $or: [{ studentId }, { _id: { $in: [...stage3Ids, `prototype:${cohortId()}:${studentId}`] } }],
      }, { session })).deletedCount);
      count("finalReports", (await finalReports().deleteMany({ studentId }, { session })).deletedCount);
      count("courseEnrolments", removeCandidate ? await deleteCourseRecord(studentId, session) : 0);
      count("resultEmails", (await mongoose.connection.db!.collection("resultEmails").deleteMany({ _id: studentId as never }, { session })).deletedCount);
      count("archivedAttempts", (await archivedAttempts().deleteMany({ studentId, stage: { $in: stages as (2 | 3 | 4)[] } }, { session })).deletedCount);
      count("retryRequests", (await retryRequests().deleteMany({ studentId, stage: { $in: stages as (2 | 3 | 4)[] } }, { session })).deletedCount);
      count("proctoringEvents", (await proctoringEvents().deleteMany({ studentId, stage: { $in: stages as (2 | 3 | 4)[] } }, { session })).deletedCount);
      count("proctoringConsents", (await mongoose.connection.db!.collection("proctoringConsents")
        .deleteMany({ studentId, stage: { $in: stages } }, { session })).deletedCount);
      const codeStages = stages.filter(s => s !== 4) as (2 | 3)[];
      if (codeStages.length) count("accessCodeUses", (await accessCodeUses().deleteMany({ studentId, stage: { $in: codeStages } }, { session })).deletedCount);
      if (removeCandidate) count("students", (await Student.deleteOne({ _id: studentId }, { session })).deletedCount);
      else await Student.updateOne({ _id: studentId }, { $unset: Object.fromEntries(stages.map(s => [`screening.stage${s}`, ""])) }, { session });
    });
  } catch (error) {
    await markers().insertOne({ _id: randomUUID() as never, at: Date.now(), adminId: actor.id, adminEmail: actor.email, action,
      studentId, scope: removeCandidate ? "candidate" : String(scope), outcome: "failure" });
    await audit(actor, action, { studentId, outcome: "failure", details: "Nothing was deleted: the transaction did not complete." });
    throw error;
  }
  // The marker records who deleted what kind of data and when; it holds no answers or personal details.
  await markers().insertOne({ _id: randomUUID() as never, at: Date.now(), adminId: actor.id, adminEmail: actor.email, action,
    studentId, scope: removeCandidate ? "candidate" : String(scope), outcome: "success", counts: removed });
  await audit(actor, action, { studentId, details: removeCandidate ? "All candidate records" : `Scope: ${scope === "all" ? "Stages 2–4" : "Stage " + scope}` });
  return removed;
}
export type { ProctoringCounts };
export { tally };
