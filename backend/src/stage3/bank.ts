import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import mongoose from "mongoose";
import { z } from "zod";
import {
  STAGE_3_DURATION_SECONDS,
  minimumWords,
  type CaseQuestion,
} from "@bfsi/validation";

export const bankVersion = "stage3-draft-v2";
const text = z.string().min(1);
const schema = z.object({
  bankVersion: z.literal(bankVersion),
  durationSeconds: z.literal(STAGE_3_DURATION_SECONDS),
  minimumWords: z.literal(minimumWords),
  maximumMarks: z.literal(1500),
  rubric: z
    .array(
      z.object({ criterion: text, weightPercent: z.number().int().positive() }),
    )
    .length(5),
  questions: z
    .array(
      z.object({
        id: z.string().regex(/^[ABC][123]$/),
        title: text,
        category: text,
        difficulty: z.enum(["Easy", "Medium", "Difficult"]),
        marks: z.number().int(),
        minutes: z.number().int(),
        concepts: z.array(z.object({ title: text, text })).min(1),
        question: text,
        expected: text,
        model: text,
        elements: text,
        explanation: text,
        alternatives: z
          .array(
            z.object({
              approach: text,
              maximum: z.number().int().nonnegative(),
            }),
          )
          .min(1),
      }),
    )
    .length(9),
});
export type BankQuestion = z.infer<typeof schema>["questions"][number] & {
  _id: string;
  version: string;
  setId: string;
  minimumWords: number;
  rubric: { criterion: string; maximum: number }[];
};
export const cases = () =>
  mongoose.connection.db!.collection<BankQuestion>("stage3Questions");
export async function seedStage3() {
  const bank = schema.parse(
    JSON.parse(
      readFileSync(resolve(__dirname, "../../private/stage3.json"), "utf8"),
    ),
  );
  if (
    bank.rubric.map((r) => r.weightPercent).join() !== "30,20,20,20,10" ||
    new Set(bank.questions.map((q) => q.id)).size !== 9
  )
    throw Error("Invalid Stage 3 blueprint");
  for (const q of bank.questions) {
    const i = Number(q.id[1]) - 1;
    if (
      q.marks !== [300, 500, 700][i] ||
      q.minutes !== [5, 7, 8][i] ||
      q.difficulty !== ["Easy", "Medium", "Difficult"][i] ||
      q.alternatives.some((a) => a.maximum > q.marks)
    )
      throw Error("Invalid Stage 3 question");
    const value = {
      ...q,
      version: bankVersion,
      setId: q.id[0],
      minimumWords,
      rubric: bank.rubric.map((r) => ({
        criterion: r.criterion,
        maximum: (r.weightPercent * q.marks) / 100,
      })),
    };
    const _id = bankVersion + ":" + q.id;
    await cases().updateOne({ _id }, { $setOnInsert: value }, { upsert: true });
    const existing = await cases().findOne({ _id });
    for (const k of Object.keys(value) as (keyof typeof value)[])
      if (JSON.stringify(existing?.[k]) !== JSON.stringify(value[k]))
        throw Error("Stage 3 bank version already has different content");
  }
}
export function visibleCase(q: BankQuestion, show: boolean): CaseQuestion {
  const {
    id,
    title,
    category,
    marks,
    concepts,
    question,
    expected,
    model,
    elements,
    explanation,
  } = q;
  return {
    id,
    title,
    category,
    marks,
    concepts,
    question,
    ...(show ? { reference: { expected, model, elements, explanation } } : {}),
  };
}
