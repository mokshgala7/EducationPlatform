import { randomInt } from "node:crypto";
import {
  blankResponse,
  blueprint,
  type Detail,
  type Item,
  type Memory,
  type Qualification,
  type ResponseState,
  type Score,
  type SetId,
} from "@bfsi/validation";
export const bankVersion = "r003-recall-v1";
import { STAGE_2_DURATION_SECONDS } from "@bfsi/validation";
export const duration = STAGE_2_DURATION_SECONDS * 1000;
export const optionId = (sourceKey: string) => "opt_" + sourceKey.toLowerCase();
const optionSource = (id: string) =>
  id.startsWith("opt_") ? id.slice(4).toUpperCase() : id;
export interface Question {
  id: string;
  setId: string;
  category: string;
  marks: number;
  difficulty: string;
  stem: string;
  kind: string;
  options: Record<string, string>;
  correct: string;
  explanation: string;
  visual: string | null;
  memory: Memory | null;
}
export interface Exposure {
  value: string;
  stimulusId: string;
  cycle?: number;
  start?: number;
  end?: number;
  visits: number[];
}
export interface Attempt {
  _id: string;
  studentId: string;
  cohort: string;
  setId: SetId;
  bankVersion: string;
  showAnswers: boolean;
  order: string[];
  options: Record<string, string[]>;
  responses: Record<string, ResponseState>;
  memory: Record<Memory, Exposure>;
  startedAt: number;
  expiresAt: number;
  submittedAt?: number;
  index: number;
  revision: number;
  status: "in_progress" | "submitted";
  result?: Score;
  qualification?: Qualification;
}
export const schedule = {
  number: { expose: 5, recall: 34 },
  word: { expose: 15, recall: 45 },
};
export const types: Memory[] = ["number", "word"];
export function shuffle<T>(input: T[]) {
  const a = input.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export function sequence(qs: Question[]) {
  const order = shuffle(qs.filter((q) => !q.memory)).map((q) => q.id);
  for (const t of types)
    order.splice(schedule[t].recall, 0, qs.find((q) => q.memory === t)!.id);
  return order;
}
export function validateBank(qs: Question[]) {
  for (const set of ["A", "B", "C"]) {
    const group = qs.filter((q) => q.setId === set);
    if (group.length !== 50 || new Set(group.map((q) => q.id)).size !== 50)
      throw Error("Question count mismatch");
    for (const [c, count, marks] of blueprint) {
      const items = group.filter((q) => q.category === c);
      if (
        items.length !== count ||
        items.reduce((s, q) => s + q.marks, 0) !== marks
      )
        throw Error("Category mismatch");
    }
    for (const [d, n, m] of [
      ["Easy", 30, 20],
      ["Medium", 15, 40],
      ["Difficult", 5, 60],
    ] as const)
      if (group.filter((q) => q.difficulty === d && q.marks === m).length !== n)
        throw Error("Difficulty mismatch");
    for (const t of types)
      if (group.filter((q) => q.memory === t && q.marks === 40).length !== 1)
        throw Error("Memory mismatch");
    if (
      group.some(
        (q) =>
          !q.stem ||
          !q.explanation ||
          (q.kind === "mcq" && !q.options[q.correct]),
      )
    )
      throw Error("Incomplete question");
  }
}
export function publicItem(q: Question, a: Attempt, hints: boolean): Item {
  const order = a.options[q.id];
  const options = order.map((id, i) => ({
    id,
    text:
      q.visual && q.options[optionSource(id)].startsWith("Tile ")
        ? "Tile " + String.fromCharCode(65 + i)
        : q.options[optionSource(id)],
  }));
  return {
    id: q.id,
    stem: q.stem,
    kind: q.kind,
    visual: q.visual,
    category: q.category,
    memory: q.memory,
    options,
    ...(hints && !q.memory
      ? {
          hint: {
            answer: answerLabel(keyFor(q, a), options),
            explanation: q.explanation,
          },
        }
      : {}),
  };
}
function keyFor(q: Question, a: Attempt) {
  return q.kind === "mcq" && a.options[q.id].includes(optionId(q.correct))
    ? optionId(q.correct)
    : q.correct;
}
function answerLabel(value: string, options: Item["options"]) {
  const i = options.findIndex((o) => o.id === value);
  return i < 0 ? value : String.fromCharCode(65 + i) + " — " + options[i].text;
}
function currency(s: string) {
  const plain = s.trim().replace(/^(?:₹|Rs\.?|INR)\s*/i, "");
  if (
    !/^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?$/.test(
      plain,
    )
  )
    return NaN;
  return Number(plain.replaceAll(",", ""));
}
export function score(a: Attempt, qs: Question[]): Score {
  const details: Detail[] = a.order.map((id) => {
    const q = qs.find((x) => x.id === id)!;
    const value = (a.responses[id] ?? blankResponse()).answer.trim();
    const key = q.memory ? a.memory[q.memory].value : keyFor(q, a);
    const right =
      value !== "" &&
      (q.memory === "word"
        ? value.toLowerCase() === key.toLowerCase()
        : q.kind === "typed" && !q.memory
          ? currency(value) === currency(key)
          : value === key);
    const item = publicItem(q, a, false);
    return {
      item,
      response: answerLabel(value, item.options),
      correct: answerLabel(key, item.options),
      explanation: q.explanation,
      earned: right ? q.marks : 0,
      maximum: q.marks,
      status: !value ? "unanswered" : right ? "correct" : "incorrect",
    };
  });
  return {
    total: details.reduce((s, d) => s + d.earned, 0),
    answered: details.filter((d) => d.status !== "unanswered").length,
    correct: details.filter((d) => d.status === "correct").length,
    details,
    categories: blueprint.map(([name, , maximum]) => ({
      name,
      maximum,
      earned: details
        .filter((d) => d.item.category === name)
        .reduce((s, d) => s + d.earned, 0),
    })),
  };
}
export function initialQualification(
  mode: Qualification["mode"],
  limit: number,
  total: number,
): Qualification {
  return {
    mode,
    limit,
    version: "selection-v1",
    status:
      mode === "top_n"
        ? "pending"
        : total >= 1125
          ? "qualified"
          : "not_qualified",
  };
}
export function ranks(scores: number[], limit: number) {
  const sorted = [...scores].sort((a, b) => b - a);
  return scores.map((s) => {
    const rank = sorted.indexOf(s) + 1;
    const end = sorted.lastIndexOf(s) + 1;
    return {
      rank,
      status:
        rank > limit ? "not_qualified" : end > limit ? "tie" : "qualified",
    } as const;
  });
}
export function locked(a: Attempt, t: Memory) {
  return !a.memory[t].end || a.memory[t].visits.length < 20;
}
