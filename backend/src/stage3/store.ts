import mongoose from "mongoose";
import { randomUUID, randomInt } from "node:crypto";
import {
  STAGE_3_DURATION_SECONDS,
  countWords,
  type SetId,
  type WrittenResponse,
  type WrittenEvaluation,
} from "@bfsi/validation";
import { Student } from "../student";
import { ExamError } from "../assessment/store";
import { shuffle } from "../assessment/domain";
import { bankVersion, cases } from "./bank";
import { checkCode, claimCode, deviceHashOf, type AccessCode } from "../access/codes";
export interface WrittenAttempt {
  _id: string;
  studentId: string;
  stage2AttemptId: string;
  cohort: string;
  setId: SetId;
  version: string;
  order: string[];
  startedAt: number;
  expiresAt: number;
  submittedAt?: number;
  index: number;
  revision: number;
  /** True when the attempt was started in authorised testing mode. */
  showAnswers: boolean;
  accessCode?: string;
  /** Hash of the device token of the browser that started the attempt; other devices are refused while it runs. */
  deviceHash?: string;
  responses: Record<string, WrittenResponse>;
  evaluation?: WrittenEvaluation;
}
export const written = () =>
  mongoose.connection.db!.collection<WrittenAttempt>("stage3Attempts");
export async function initStage3() {
  await Promise.all([
    written().createIndex({ stage2AttemptId: 1 }, { unique: true }),
    written().createIndex({ submittedAt: 1, expiresAt: 1 }),
    cases().createIndex({ version: 1, setId: 1 }),
  ]);
}
export function setPolicy() {
  return process.env.STAGE3_SET_POLICY === "random" ? "random" : "manual";
}
export async function startWritten(
  studentId: string,
  stage2AttemptId: string,
  cohort: string,
  wanted?: SetId,
  options: { code?: AccessCode; deviceToken?: string; tester?: boolean; retry?: { setId: SetId; attemptId: string } } = {},
) {
  const key = { stage2AttemptId };
  // Refreshing or reconnecting resumes the existing attempt and never consumes another code use.
  const existing = await written().findOne(key);
  if (existing) return existing;
  const setId = options.retry?.setId ?? options.code?.setId ?? (!options.tester ? undefined
    : wanted ?? (setPolicy() === "random" ? ("ABC"[randomInt(3)] as SetId) : undefined));
  if (!setId) throw new ExamError(422, "Enter your assessment code.");
  const qs = await cases()
    .find({ version: bankVersion, setId })
    .sort({ id: 1 })
    .toArray();
  if (qs.length !== 3 || qs.reduce((sum, q) => sum + q.marks, 0) !== 1500)
    throw new ExamError(503, "The Stage 3 question bank has not been seeded.");
  const id = options.retry?.attemptId ?? randomUUID();
  try {
    await mongoose.connection.transaction(async (session) => {
      if (await written().findOne(key, { session })) return;
      if (options.code && !options.retry) await claimCode(await checkCode(3, options.code._id, session), studentId, options.deviceToken, id, session);
      const now = Date.now();
      await written().insertOne(
        {
          _id: id,
          studentId,
          stage2AttemptId,
          cohort,
          setId,
          version: bankVersion,
          order: shuffle(qs.map((q) => q.id)), // each student gets the three cases in a different order
          startedAt: now,
          expiresAt: now + STAGE_3_DURATION_SECONDS * 1000,
          index: 0,
          revision: 0,
          responses: {},
          showAnswers: options.tester === true,
          ...(options.code ? { accessCode: options.code._id } : {}),
          ...(deviceHashOf(options.deviceToken) ? { deviceHash: deviceHashOf(options.deviceToken) } : {}),
        },
        { session },
      );
      await Student.updateOne(
        { _id: studentId },
        {
          $set: {
            "screening.stage3": { attemptId: id, status: "in_progress" },
          },
        },
        { session },
      );
    });
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e;
  }
  return (await written().findOne(key))!;
}
export async function finishWritten(a: WrittenAttempt, manual = false) {
  if (a.submittedAt || (!manual && a.expiresAt > Date.now())) return a;
  await mongoose.connection.transaction(async (session) => {
    const current = await written().findOne({ _id: a._id }, { session });
    if (
      !current ||
      current.submittedAt ||
      (!manual && current.expiresAt > Date.now())
    )
      return;
    const submittedAt = Math.min(Date.now(), current.expiresAt);
    const evaluation: WrittenEvaluation = {
      status: "pending",
      totalMarks: null,
      lines: current.order.map((questionId) => ({
        questionId,
        marks: countWords(current.responses[questionId]?.text ?? "") ? null : 0,
      })),
    };
    await written().updateOne(
      { _id: a._id, submittedAt: { $exists: false } },
      {
        $set: { submittedAt, evaluation },
        $inc: { revision: 1 },
      },
      { session },
    );
    await Student.updateOne(
      { _id: a.studentId, "screening.stage3.attemptId": a._id },
      {
        $set: {
          "screening.stage3.status": "submitted",
          "screening.stage3.submittedAt": new Date(submittedAt),
          "screening.stage3.evaluationStatus": "pending",
        },
      },
      { session },
    );
  });
  return (await written().findOne({ _id: a._id }))!;
}
export async function sweepStage3() {
  for await (const a of written().find({
    submittedAt: { $exists: false },
    expiresAt: { $lte: Date.now() },
  }))
    await finishWritten(a);
}
