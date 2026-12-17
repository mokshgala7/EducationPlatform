import { sanitizeAnswerHtml } from "@bfsi/validation";
import mongoose from "mongoose";
import { z } from "zod";
import {
  countWords, evaluationLevels, type EvaluationAttemptView, type EvaluationAuditEntry, type EvaluationLineSnapshot,
  type EvaluationQueueItem, type WrittenEvaluation,
} from "@bfsi/validation";
import { createHash } from "node:crypto";
import { Student } from "../student";
import { ExamError, cohortId } from "../assessment/store";
import { cases, type BankQuestion } from "./bank";
import { finishWritten, written, type WrittenAttempt } from "./store";
import { stage3Case } from "../scoring/engine";
import { refreshFinalReport, requireConfig, stage3For } from "../scoring/report";
import { notifyResults } from "../mail/results";
import { aiState } from "./ai";
import { Q, display } from "../scoring/rational";

export interface EvaluationInput {
  response: string;
  item: BankQuestion;
}
/** Level-based marking: the evaluator selects an approach and a level (0–4) per criterion; marks are computed. */
const marking = z
  .object({
    attemptId: z.string().uuid(),
    method: z.string().trim().min(1).max(80).default("manual-levels"),
    evaluator: z.string().trim().min(1).max(120),
    /** Required when an evaluated attempt is changed. */
    reason: z.string().trim().max(1000).optional(),
    lines: z
      .array(
        z.object({
          questionId: z.string().regex(/^[ABC][123]$/),
          approachIndex: z.number().int().min(0),
          levels: z.array(z.number().int().min(0).max(4)).length(5),
          /** AI marking: one short justification per criterion, in criterion order. */
          justifications: z.array(z.string().max(600)).length(5).optional(),
          feedback: z.string().max(2000).optional(),
        }).strict(),
      )
      .max(3),
    feedback: z.string().max(4000).optional(),
    strengths: z.string().max(2000).optional(),
    improvements: z.string().max(2000).optional(),
  })
  .strict();
export type MarkingInput = z.input<typeof marking>;

export function evaluationInputs(
  a: WrittenAttempt,
  questions: BankQuestion[],
): EvaluationInput[] {
  return a.order.map((id) => ({
    response: a.responses[id]?.text ?? "",
    item: questions.find((q) => q.id === id)!,
  }));
}

export const keyFingerprint = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 12);
type StoredLine = WrittenEvaluation["lines"][number] & { approachIndex?: number | null; levels?: number[]; exact?: string };
const snapshot = (lines: StoredLine[]): EvaluationLineSnapshot[] => lines.map(l => ({
  questionId: l.questionId, approachIndex: l.approachIndex ?? null, levels: l.levels ?? [], marks: Q.of(l.exact ?? l.marks ?? 0).truncate(2),
}));

export async function recordEvaluation(input: unknown, actorKey = "") {
  const data = marking.parse(input);
  const cfg = requireConfig();
  let studentId: string | undefined;
  let revised = false;
  await mongoose.connection.transaction(async (session) => {
    const a = await written().findOne({ _id: data.attemptId }, { session });
    if (!a?.submittedAt || !a.evaluation)
      throw new ExamError(409, "A submitted Stage 3 attempt is required.");
    const questions = await cases()
      .find({ version: a.version, id: { $in: a.order } }, { session })
      .toArray();
    const revising = a.evaluation.status === "evaluated";
    // Only a real change of approach or levels counts (re-saving the same marks does not email the student again).
    const key = (ls: { questionId: string; approachIndex?: number | null; levels?: number[] }[] = []) =>
      JSON.stringify(ls.filter(l => l.levels?.length).map(l => [l.questionId, l.approachIndex ?? null, l.levels]).sort());
    revised = revising && key(a.evaluation.lines as never) !== key(data.lines);
    if (revising && !data.reason)
      throw new ExamError(422, "Give a reason for changing an existing evaluation.");
    const inputs = evaluationInputs(a, questions);
    const answered = inputs.filter((x) => countWords(x.response));
    if (
      data.lines.length !== answered.length ||
      new Set(data.lines.map((x) => x.questionId)).size !== answered.length ||
      data.lines.some((x) => !answered.some((q) => q.item.id === x.questionId))
    )
      throw new ExamError(422, "Select an approach and five criterion levels for every answered case.");
    const lines = inputs.map(({ item, response }) => {
      if (!countWords(response))
        return { questionId: item.id, marks: 0, exact: "0", approachIndex: null, levels: undefined, tier: undefined };
      const line = data.lines.find((x) => x.questionId === item.id)!;
      const approach = cfg.stage3.cases[item.id]?.approaches.find(x => x.index === line.approachIndex);
      if (!approach) throw new ExamError(422, `Choose a listed approach for case ${item.id}.`);
      const result = stage3Case(cfg, { questionId: item.id, approachIndex: line.approachIndex, levels: line.levels });
      return {
        questionId: item.id,
        marks: result.marks.toNumber(),
        exact: result.marks.toString(),
        approachIndex: line.approachIndex,
        tier: approach.tier,
        levels: line.levels,
        criteria: item.rubric.map((r, i) => ({
          criterion: r.criterion, level: line.levels[i],
          marks: result.criterionMarks[i].toNumber(), exact: result.criterionMarks[i].toString(),
          ...(line.justifications ? { reason: line.justifications[i] } : {}),
        })),
        feedback: line.feedback,
      };
    });
    const total = lines.reduce((s, l) => s.add(l.exact), Q.of(0));
    const evaluation: WrittenEvaluation & Record<string, unknown> = {
      status: "evaluated",
      totalMarks: total.toNumber(),
      lines,
      evaluatedAt: Date.now(),
      method: data.method,
      evaluator: data.evaluator,
      keyFingerprint: keyFingerprint(actorKey),
      rubricVersion: a.version,
      configVersion: cfg.meta.configVersion,
      exactTotal: total.toString(),
      feedback: data.feedback,
      strengths: data.strengths,
      improvements: data.improvements,
    };
    // Re-evaluation is allowed; the previous evaluation is preserved, and every marking is added to the audit trail.
    const audit: EvaluationAuditEntry = {
      at: evaluation.evaluatedAt as number,
      evaluator: data.evaluator,
      keyFingerprint: keyFingerprint(actorKey),
      action: revising ? "revised" : "evaluated",
      ...(revising ? { reason: data.reason } : {}),
      previous: revising ? snapshot(a.evaluation.lines as StoredLine[]) : null,
      revised: snapshot(lines as StoredLine[]),
    };
    const update = await written().updateOne(
      { _id: a._id, revision: a.revision },
      {
        $set: { evaluation },
        $push: revising ? { evaluationHistory: a.evaluation, evaluationAudit: audit } : { evaluationAudit: audit },
        $inc: { revision: 1 },
      } as never,
      { session },
    );
    if (!update.modifiedCount) throw new ExamError(409, "The attempt changed. Reload and try again.");
    await Student.updateOne(
      { _id: a.studentId, "screening.stage3.attemptId": a._id },
      { $set: { "screening.stage3.evaluationStatus": "evaluated", "screening.stage3.marks": evaluation.totalMarks } },
      { session },
    );
    studentId = a.studentId;
  });
  if (studentId) {
    await refreshFinalReport(studentId).catch(error => console.error("Final report refresh failed", error));
    notifyResults(studentId, revised);
  }
  return studentId;
}

export async function evaluationQueue(): Promise<EvaluationQueueItem[]> {
  const list = await written().find({ cohort: cohortId(), submittedAt: { $exists: true } }).sort({ submittedAt: 1 }).toArray();
  const students = await Student.find({ _id: { $in: list.map(a => a.studentId) } }, "fullName rollNumber").lean();
  return list.map(a => {
    const s = students.find(x => String(x._id) === a.studentId);
    return {
      attemptId: a._id, studentId: a.studentId, fullName: s?.fullName ?? "Unknown", rollNumber: s?.rollNumber ?? "",
      setId: a.setId, submittedAt: a.submittedAt!, status: a.evaluation?.status === "evaluated" ? "evaluated" : "pending",
      ai: aiState(a),
      answered: Object.values(a.responses).filter(r => countWords(r.text)).length,
    };
  });
}

export async function evaluationView(attemptId: string): Promise<EvaluationAttemptView> {
  const cfg = requireConfig();
  const record = await written().findOne({ _id: attemptId });
  if (!record) throw new ExamError(404, "Stage 3 attempt not found.");
  const a = await finishWritten(record);
  if (!a.submittedAt) throw new ExamError(409, "This Stage 3 attempt has not been submitted yet.");
  const student = await Student.findById(a.studentId, "fullName rollNumber").lean();
  const questions = await cases().find({ version: a.version, id: { $in: a.order } }).toArray();
  const anchors = (cfg.stage3 as { anchors?: Record<string, string[]> }).anchors ?? {};
  const stored = a as WrittenAttempt & { evaluationAudit?: EvaluationAuditEntry[] };
  const evaluation = a.evaluation as (WrittenEvaluation & { evaluator?: string; evaluatedAt?: number }) | undefined;
  return {
    evaluatedBy: evaluation?.status === "evaluated" ? evaluation.evaluator : undefined,
    evaluatedAt: evaluation?.status === "evaluated" ? evaluation.evaluatedAt : undefined,
    history: stored.evaluationAudit ?? [],
    attemptId: a._id,
    student: { fullName: student?.fullName ?? "Unknown", rollNumber: student?.rollNumber ?? "" },
    setId: a.setId,
    status: a.evaluation?.status === "evaluated" ? "evaluated" : "pending",
    ai: aiState(a),
    ...(a.evaluation?.status === "evaluated" ? { notes: {
      strengths: (a.evaluation as { strengths?: string }).strengths, improvements: (a.evaluation as { improvements?: string }).improvements,
      feedback: (a.evaluation as { feedback?: string }).feedback } } : {}),
    score10: a.evaluation?.status === "evaluated" ? display(stage3For(cfg, a)?.score10 ?? null) : undefined,
    cases: a.order.map(id => {
      const q = questions.find(x => x.id === id)!;
      const c = cfg.stage3.cases[id];
      const saved = a.evaluation?.lines.find(l => l.questionId === id);
      const response = a.responses[id]?.text ?? "";
      return {
        id, title: q.title, difficulty: q.difficulty, marks: q.marks, question: q.question, concepts: q.concepts,
        response, words: countWords(response),
        ...(a.responses[id]?.html ? { responseHtml: sanitizeAnswerHtml(a.responses[id]!.html!) } : {}),
        reference: { expected: q.expected, model: q.model, elements: q.elements, explanation: q.explanation },
        approaches: c.approaches.map(ap => ({
          // The description may have been edited in the admin portal; the tier and ceiling come from the scoring configuration.
          index: ap.index, approach: q.alternatives?.[ap.index]?.approach ?? ap.approach, tier: ap.tier,
          ceilingPercent: Q.of(cfg.stage3.tiers[ap.tier].fraction).mul(100).truncate(0),
          ceiling: Q.of(cfg.stage3.tiers[ap.tier].fraction).mul(c.marks).truncate(2),
          definition: cfg.stage3.tiers[ap.tier].definition,
        })),
        criteria: c.criteria.map(cr => ({ ...cr, anchors: anchors[cr.name] ?? [] })),
        ...(saved && a.evaluation?.status === "evaluated" ? {
          saved: {
            approachIndex: saved.approachIndex ?? null,
            levels: saved.levels ?? [],
            marks: Q.of(saved.exact ?? saved.marks ?? 0).truncate(2),
            criterionMarks: (saved.criteria ?? []).map(cr => Q.of(cr.exact ?? cr.marks).truncate(2)),
            feedback: saved.feedback,
            justifications: ((saved as { criteria?: { reason?: string }[] }).criteria ?? []).map(cr => cr.reason ?? ""),
          },
        } : {}),
      };
    }),
  };
}
export const levelLabels = evaluationLevels;
