/**
 * Admin question editor. Administrators can change the wording of any question (Stages 2–4), its options and,
 * for Stage 2 typed questions, the answer key. Multiple-choice keys are read-only: scoring rates options from the
 * private scoring configuration, so changing the key here would not change any score. Structure never changes: question and option IDs, counts, sets, difficulty and the
 * scoring configuration stay as they are, so scoring keeps working. Every change is written to the Activity Logs.
 */
import { z } from "zod";
import { stage4Sections, type EditableQuestion, type QuestionEdit } from "@bfsi/validation";
import { bankVersion as stage2Version } from "../assessment/domain";
import { ExamError, questions } from "../assessment/store";
import { bankVersion as stage3Version, cases } from "../stage3/bank";
import { stage4BankForEditing } from "../stage4/bank";
import { loadStage4Edits, stage4EditFor, stage4Edits } from "../stage4/edits";
import type { AdminActor } from "./auth";
import { audit } from "./audit";

type Edited = { editedAt?: number; editedBy?: string };
const editedOf = (q: Edited) => q.editedAt ? { at: q.editedAt, by: q.editedBy ?? "" } : null;
const field = (key: string, label: string, value: string, multiline = true) => ({ key, label, value, multiline });
const summary = (text: string) => text.length > 160 ? text.slice(0, 157) + "…" : text;

export async function listQuestions(stage: 2 | 3 | 4): Promise<EditableQuestion[]> {
  if (stage === 2) {
    const list = await questions().find({ version: stage2Version }).sort({ setId: 1, _id: 1 }).toArray();
    return list.sort((a, b) => a.setId.localeCompare(b.setId) || a.id.localeCompare(b.id, undefined, { numeric: true }))
      .map(q => ({
        stage, id: q.id, group: "Set " + q.setId, label: `${q.category} · ${q.difficulty}${q.memory ? " · memory recall" : ""}`,
        fields: [field("stem", "Question", q.stem), field("explanation", "Explanation", q.explanation ?? "")],
        options: Object.entries(q.options ?? {}).map(([id, text]) => ({ id, text })),
        // Memory-recall answers are the value shown to each student, so they have no fixed key.
        correct: q.memory ? null : q.kind === "mcq"
          ? { value: q.correct, choices: Object.keys(q.options), locked: true }
          : { value: q.correct, choices: null },
        edited: editedOf(q as Edited),
      }));
  }
  if (stage === 3) {
    const list = await cases().find({ version: stage3Version }).toArray();
    return list.sort((a, b) => a.id.localeCompare(b.id)).map(q => ({
      stage, id: q.id, group: "Set " + q.setId, label: `${q.title} · ${q.category} · ${q.difficulty}`,
      fields: [
        field("title", "Title", q.title, false), field("category", "Category", q.category, false),
        field("question", "Case question", q.question),
        ...q.concepts.flatMap((c, i) => [
          field(`concept.${i}.title`, `Concept ${i + 1} title`, c.title, false), field(`concept.${i}.text`, `Concept ${i + 1} text`, c.text),
        ]),
        field("expected", "Expected answer", q.expected), field("model", "Model answer", q.model),
        field("elements", "Key elements", q.elements), field("explanation", "Explanation", q.explanation),
        // Descriptions of the acceptable answer approaches. The score ceiling of each approach is fixed.
        ...q.alternatives.map((alt, i) => field(`approach.${i}`, `Answer approach ${i + 1} (scores up to ${alt.maximum} of ${q.marks} marks)`, alt.approach)),
      ],
      options: [], correct: null, edited: editedOf(q as Edited),
    }));
  }
  const bank = stage4BankForEditing();
  return bank.sections.flatMap((section, i) => section.map(q => {
    const edit = stage4EditFor(q.id);
    return {
      stage, id: q.id, group: `Part ${stage4Sections[i].code} — ${stage4Sections[i].name}`, label: q.measure,
      fields: [field("text", "Question", q.text)],
      // Parts A and B use the shared five-point agreement scale, which is not edited per question.
      options: i >= 2 ? q.options.map(o => ({ id: o.id, text: o.text })) : [],
      correct: null, edited: edit ? { at: edit.at, by: edit.by } : null,
    } satisfies EditableQuestion;
  }));
}

const textValue = z.string().trim().min(1, "Every field needs text.").max(10_000);
export const questionEdit = z.object({
  stage: z.union([z.literal(2), z.literal(3), z.literal(4)]),
  id: z.string().regex(/^[\w-]{1,12}$/),
  fields: z.record(z.string().max(40), z.string().max(10_000)),
  options: z.record(z.string().max(8), textValue.pipe(z.string().max(2_000))).optional(),
  correct: z.string().trim().min(1).max(200).optional(),
}).strict();

const nonEmpty = (fields: Record<string, string>, keys: string[], optional: string[] = []) => {
  for (const key of Object.keys(fields)) if (!keys.includes(key)) throw new ExamError(422, `Unknown field: ${key}.`);
  for (const key of keys) {
    const value = fields[key]?.trim();
    if (!value && !optional.includes(key)) throw new ExamError(422, "Every field needs text.");
  }
};

export async function saveQuestion(edit: QuestionEdit, actor: AdminActor) {
  const stamp = { editedAt: Date.now(), editedBy: actor.email };
  const t = (v: string | undefined) => (v ?? "").trim();
  if (edit.stage === 2) {
    const q = await questions().findOne({ version: stage2Version, id: edit.id });
    if (!q) throw new ExamError(404, "Question not found.");
    nonEmpty(edit.fields, ["stem", "explanation"], ["explanation"]);
    const options = { ...q.options };
    for (const [id, text] of Object.entries(edit.options ?? {})) {
      if (!(id in options)) throw new ExamError(422, "Options cannot be added or removed.");
      options[id] = text.trim();
    }
    let correct = q.correct;
    if (edit.correct !== undefined && !q.memory) {
      if (q.kind === "mcq" && edit.correct !== q.correct)
        throw new ExamError(422, "The correct option of a multiple-choice question cannot be changed here: scoring uses the option rated correct in the scoring configuration.");
      correct = edit.correct;
    }
    await questions().updateOne({ _id: q._id }, { $set: { stem: t(edit.fields.stem), explanation: t(edit.fields.explanation), options, correct, ...stamp } });
  } else if (edit.stage === 3) {
    const q = await cases().findOne({ version: stage3Version, id: edit.id });
    if (!q) throw new ExamError(404, "Question not found.");
    const conceptKeys = q.concepts.flatMap((_, i) => [`concept.${i}.title`, `concept.${i}.text`]);
    const approachKeys = q.alternatives.map((_, i) => `approach.${i}`);
    // Approach descriptions are optional in a request (older clients); when sent they must have text.
    for (const key of approachKeys) if (key in edit.fields && !edit.fields[key]?.trim()) throw new ExamError(422, "Every field needs text.");
    nonEmpty(Object.fromEntries(Object.entries(edit.fields).filter(([k]) => !approachKeys.includes(k))),
      ["title", "category", "question", "expected", "model", "elements", "explanation", ...conceptKeys]);
    const f = edit.fields;
    await cases().updateOne({ _id: q._id }, { $set: {
      title: t(f.title), category: t(f.category), question: t(f.question), expected: t(f.expected), model: t(f.model),
      elements: t(f.elements), explanation: t(f.explanation),
      concepts: q.concepts.map((_, i) => ({ title: t(f[`concept.${i}.title`]), text: t(f[`concept.${i}.text`]) })),
      alternatives: q.alternatives.map((alt, i) => ({ ...alt, approach: f[`approach.${i}`] !== undefined ? t(f[`approach.${i}`]) : alt.approach })), ...stamp,
    } });
  } else {
    const q = stage4BankForEditing().sections.flat().find(x => x.id === edit.id);
    if (!q) throw new ExamError(404, "Question not found.");
    nonEmpty(edit.fields, ["text"]);
    const ids = new Set(q.options.map(o => o.id));
    const editable = /^[SK]\d/.test(q.id);
    if (edit.options && (!editable || Object.keys(edit.options).some(id => !ids.has(id))))
      throw new ExamError(422, "These options cannot be changed.");
    const previous = stage4EditFor(q.id);
    await stage4Edits().updateOne({ _id: q.id }, { $set: {
      text: t(edit.fields.text),
      ...(edit.options ? { options: { ...previous?.options, ...Object.fromEntries(Object.entries(edit.options).map(([k, v]) => [k, v.trim()])) } } : {}),
      at: stamp.editedAt, by: actor.email,
    } }, { upsert: true });
    await loadStage4Edits();
  }
  await audit(actor, "question.edited", { target: `Stage ${edit.stage} · ${edit.id}`,
    details: [Object.keys(edit.fields).length ? "wording" : "", edit.options ? "options" : "", edit.correct ? "answer key" : ""].filter(Boolean).join(", ") || null });
  return (await listQuestions(edit.stage)).find(q => q.id === edit.id)!;
}
