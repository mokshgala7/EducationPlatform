import mongoose, { type ClientSession } from "mongoose";
import { Student } from "../student";
import { written } from "../stage3/store";
import { webinarDecision } from "./webinar";
import { stage4Sections, type Stage4View } from "@bfsi/validation";
import { type BankQuestion, stage4Bank } from "./bank";
import { type Answers, type Timing, publicQuestion, stage4Report } from "./scoring";

export interface Stage4Attempt {
  _id: string;
  studentId?: string; // Older attempts identify the candidate through their attempt ID.
  internal: boolean;
  bank: BankQuestion[][];
  section: number;
  index: number;
  revision: number;
  startedAt: number;
  expiresAt: number;
  visitedAt: number;
  timing: Timing[];
  answers: Answers;
  marked?: Record<string, boolean>;
  dwell: Record<string, number | null>;
  submittedAt?: number;
  report?: ReturnType<typeof stage4Report>;
}
export const stage4Attempts = () => mongoose.connection.db!.collection<Stage4Attempt>("stage4Attempts");
export async function initStage4() {
  await stage4Attempts().createIndex({ submittedAt: 1, expiresAt: 1 });
  const legacy = stage4Attempts().find({ submittedAt: { $exists: true }, "report.webinarEligibility": { $exists: false } });
  for await (const attempt of legacy) {
    const report = attempt.report ?? stage4Report(attempt.bank, attempt.answers, attempt.timing);
    report.webinarEligibility = webinarDecision(report);
    await mongoose.connection.transaction(async session => {
      const saved = await stage4Attempts().updateOne(
        { _id: attempt._id, "report.webinarEligibility": { $exists: false } }, { $set: { report } }, { session },
      );
      if (saved.modifiedCount) await saveCandidateDecision(attempt, report, attempt.submittedAt!, session);
    });
  }
}
const duration = (section: number) => stage4Sections[section].minutes * 60_000;

async function saveCandidateDecision(
  attempt: Stage4Attempt, report: ReturnType<typeof stage4Report>, submittedAt: number, session: ClientSession,
) {
  const studentId = attempt.studentId ?? (attempt._id.startsWith("prototype:")
    ? attempt._id.split(":").pop() : (await written().findOne({ _id: attempt._id }, { session }))?.studentId);
  if (!studentId) throw new Error("Missing candidate for Stage 4 submission.");
  const date = new Date(submittedAt);
  await Student.updateOne({
    _id: studentId,
    $or: [{ "screening.stage4.submittedAt": { $exists: false } }, { "screening.stage4.submittedAt": { $lte: date } }],
  }, { $set: { "screening.stage4": { attemptId: attempt._id, submittedAt: date, webinarEligibility: report.webinarEligibility } } }, { session });
}

export async function startStage4(id: string, internal: boolean, studentId: string) {
  const existing = await stage4Attempts().findOne({ _id: id });
  if (existing) return existing;
  const bank = stage4Bank(internal);
  const now = Date.now();
  const record: Stage4Attempt = { _id: id, studentId, internal, bank, section: 0, index: 0, revision: 0,
    startedAt: now, visitedAt: now, expiresAt: now + duration(0), timing: [], answers: {}, dwell: {} };
  try {
    await stage4Attempts().insertOne(record);
    return record;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    return (await stage4Attempts().findOne({ _id: id }))!;
  }
}
export async function advanceStage4(a: Stage4Attempt, requestedRevision?: number) {
  while (!a.submittedAt) {
    const now = Date.now();
    if (a.expiresAt > now && requestedRevision !== a.revision) break;
    const endedAt = Math.min(a.expiresAt, now);
    const timing = [...a.timing, { startedAt: a.startedAt, endedAt }];
    const section = a.section + 1;
    const filter = { _id: a._id, revision: a.revision };
    let saved: Stage4Attempt | null;
    if (section === stage4Sections.length) {
      const report = stage4Report(a.bank, a.answers, timing);
      saved = await mongoose.connection.transaction(async session => {
        const final = await stage4Attempts().findOneAndUpdate(filter,
          { $set: { timing, submittedAt: endedAt, report }, $inc: { revision: 1 } },
          { session, returnDocument: "after" });
        if (final) await saveCandidateDecision(final, report, endedAt, session);
        return final;
      });
    } else {
      saved = await stage4Attempts().findOneAndUpdate(filter,
        { $set: { timing, section, index: 0, startedAt: endedAt, expiresAt: endedAt + duration(section), visitedAt: endedAt },
          $inc: { revision: 1 } }, { returnDocument: "after" });
    }
    a = saved ?? (await stage4Attempts().findOne({ _id: a._id }))!;
    requestedRevision = undefined;
  }
  return a;
}
export async function sweepStage4() {
  for await (const attempt of stage4Attempts().find({ submittedAt: { $exists: false }, expiresAt: { $lte: Date.now() } }))
    await advanceStage4(attempt);
}

export function stage4View(candidate: Stage4View["candidate"], a: Stage4Attempt | null, internal: boolean): Stage4View {
  if (!a) return { candidate, internal, serverNow: Date.now() };
  const base = { candidate, internal: a.internal, serverNow: Date.now() };
  if (a.submittedAt) return {
    ...base,
    attempt: { id: a._id, section: a.section, index: a.index, revision: a.revision,
      expiresAt: a.expiresAt, submittedAt: a.submittedAt },
  };
  const questions = a.bank[a.section].map(publicQuestion);
  const answers = Object.fromEntries(questions.flatMap(q =>
    a.answers[q.id] ? [[q.id, a.answers[q.id].optionId]] : []));
  return {
    ...base,
    attempt: {
      id: a._id, section: a.section, index: a.index, revision: a.revision, expiresAt: a.expiresAt,
      progress: Object.keys(a.answers).length, questions, answers,
      marked: questions.filter(q => a.marked?.[q.id]).map(q => q.id),
    },
  };
}
