import mongoose from "mongoose";
import { z } from "zod";
import { countWords, type WrittenEvaluation } from "@bfsi/validation";
import { Student } from "../student";
import { cases, type BankQuestion } from "./bank";
import { written, type WrittenAttempt } from "./store";

export interface EvaluationInput {
  response: string;
  item: BankQuestion;
}
const marking = z
  .object({
    attemptId: z.string().uuid(),
    method: z.string().trim().min(1),
    lines: z
      .array(
        z.object({
          questionId: z.string(),
          marks: z.array(z.number().nonnegative()).length(5),
          feedback: z.string().optional(),
        }),
      )
      .max(3),
    feedback: z.string().optional(),
    strengths: z.string().optional(),
    improvements: z.string().optional(),
  })
  .strict();

export function evaluationInputs(
  a: WrittenAttempt,
  questions: BankQuestion[],
): EvaluationInput[] {
  return a.order.map((id) => ({
    response: a.responses[id]?.text ?? "",
    item: questions.find((q) => q.id === id)!,
  }));
}
export async function recordEvaluation(input: unknown) {
  const data = marking.parse(input);
  await mongoose.connection.transaction(async (session) => {
    const a = await written().findOne({ _id: data.attemptId }, { session });
    if (!a?.submittedAt || a.evaluation?.status !== "pending")
      throw Error("A submitted, unevaluated attempt is required.");
    const questions = await cases()
      .find({ version: a.version, id: { $in: a.order } }, { session })
      .toArray();
    const inputs = evaluationInputs(a, questions);
    const answered = inputs.filter((x) => countWords(x.response));
    if (
      data.lines.length !== answered.length ||
      new Set(data.lines.map((x) => x.questionId)).size !== answered.length ||
      data.lines.some((x) => !answered.some((q) => q.item.id === x.questionId))
    )
      throw Error("Supply exactly one rubric score per answered case.");
    const lines = inputs.map(({ item, response }) => {
      if (!countWords(response)) return { questionId: item.id, marks: 0 };
      const line = data.lines.find((x) => x.questionId === item.id)!;
      const criteria = item.rubric.map((r, i) => {
        if (line.marks[i] > r.maximum)
          throw Error("A criterion exceeds its maximum.");
        return { criterion: r.criterion, marks: line.marks[i] };
      });
      return {
        questionId: item.id,
        marks: criteria.reduce((sum, r) => sum + r.marks, 0),
        criteria,
        feedback: line.feedback,
      };
    });
    const evaluation: WrittenEvaluation & {
      method: string;
      rubricVersion: string;
    } = {
      status: "evaluated",
      totalMarks: lines.reduce((sum, r) => sum + r.marks, 0),
      lines,
      evaluatedAt: Date.now(),
      method: data.method,
      rubricVersion: a.version,
      feedback: data.feedback,
      strengths: data.strengths,
      improvements: data.improvements,
    };
    await written().updateOne(
      { _id: a._id, "evaluation.status": "pending" },
      { $set: { evaluation }, $inc: { revision: 1 } },
      { session },
    );
    await Student.updateOne(
      { _id: a.studentId, "screening.stage3.attemptId": a._id },
      {
        $set: {
          "screening.stage3.evaluationStatus": "evaluated",
          "screening.stage3.marks": evaluation.totalMarks,
        },
      },
      { session },
    );
  });
}
