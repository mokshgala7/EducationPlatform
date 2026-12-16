/**
 * Administrator edits to Stage 4 wording. The private bank file stays unchanged; edits are stored in MongoDB and
 * applied when a new attempt takes its copy of the bank (attempts already started keep their copy).
 */
import mongoose from "mongoose";
import type { BankQuestion } from "./bank";

export interface Stage4Edit { _id: string; text?: string; options?: Record<string, string>; at: number; by: string }
export const stage4Edits = () => mongoose.connection.db!.collection<Stage4Edit>("stage4QuestionEdits");
const current = new Map<string, Stage4Edit>();

/** Loads every edit into memory (at start-up and after each change). */
export async function loadStage4Edits() {
  const all = await stage4Edits().find().toArray();
  current.clear();
  for (const edit of all) current.set(edit._id, edit);
}
export const stage4EditFor = (id: string) => current.get(id) ?? null;
export function applyStage4Edits(q: BankQuestion): BankQuestion {
  const edit = current.get(q.id);
  if (!edit) return q;
  return { ...q, text: edit.text ?? q.text, options: q.options.map(o => ({ ...o, text: edit.options?.[o.id] ?? o.text })) };
}
