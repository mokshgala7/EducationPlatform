import { pick } from "../testing";
import { randomInt } from "node:crypto";
import {
  blankResponse,
  blueprint,
  type Detail,
  type Item,
  type Memory,
  type ResponseState,
  type SetId,
  type Stage2Responses,
} from "@bfsi/validation";
/** Question bank used for new attempts. Earlier attempts keep the version they started with. */
export const bankVersion = "r004-bfsi-quant-v1";
/**
 * Every Stage 2 bank version, its private source file, and the scoring-configuration bank version whose
 * item ratings it uses. r004 revises question wording and numbers but keeps every question ID, category,
 * difficulty and correct option ID, so the Revision 3 ratings apply unchanged (checked when seeding).
 */
export const bankVersions: Record<string, { file: string; scoredAs: string }> = {
  "r003-recall-v1": { file: "bank.json", scoredAs: "r003-recall-v1" },
  "r004-bfsi-quant-v1": { file: "bank-r4.json", scoredAs: "r003-recall-v1" },
};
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
  /** Calculation question: the on-screen calculator is offered. */
  calculatorAllowed?: boolean;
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
  /** True when the attempt was started in authorised testing mode (answers could be shown). */
  showAnswers: boolean;
  accessCode?: string;
  /** Hash of the device token of the browser that started the attempt; other devices are refused while it runs. */
  deviceHash?: string;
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
  /** Item results (Revision 3). Older attempts may also hold a legacy total and qualification, preserved untouched. */
  result?: Stage2Responses;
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
/** Question as sent to the student. `internal` adds the category, which only stored results (admin views) carry. */
export function publicItem(q: Question, a: Attempt, hints: boolean, internal = false): Item {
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
    ...(internal ? { category: q.category } : {}),
    ...(q.calculatorAllowed ? { calculator: true } : {}),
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
function matches(q: Question, a: Attempt, value: string) {
  const key = q.memory ? a.memory[q.memory].value : keyFor(q, a);
  return value !== "" &&
    (q.memory === "word"
      ? value.toLowerCase() === key.toLowerCase()
      : q.kind === "typed" && !q.memory
        ? currency(value) === currency(key)
        : value === key);
}
/** Per-item results. No total is produced: competency scores come from the unified framework. */
export function itemResults(a: Attempt, qs: Question[]): Stage2Responses {
  const details: Detail[] = a.order.map((id) => {
    const q = qs.find((x) => x.id === id)!;
    const value = (a.responses[id] ?? blankResponse()).answer.trim();
    const key = q.memory ? a.memory[q.memory].value : keyFor(q, a);
    const right = matches(q, a, value);
    const item = publicItem(q, a, false, true);
    return {
      item,
      response: answerLabel(value, item.options),
      correct: answerLabel(key, item.options),
      explanation: q.explanation,
      marks: q.marks,
      status: !value ? "unanswered" : right ? "correct" : "incorrect",
    };
  });
  return {
    version: "stage2-responses-r3",
    answered: details.filter((d) => d.status !== "unanswered").length,
    details,
  };
}
/** Inputs for the competency engine: the stable option ID for multiple-choice items and key matching for typed items. */
export function outcomes(a: Attempt, qs: Question[]) {
  return Object.fromEntries(a.order.map((id) => {
    const q = qs.find((x) => x.id === id)!;
    const value = (a.responses[id] ?? blankResponse()).answer.trim();
    return [id, {
      answered: value !== "",
      optionId: q.kind === "mcq" && value ? optionId(optionSource(value)) : undefined,
      correct: matches(q, a, value),
    }];
  }));
}
export function locked(a: Attempt, t: Memory) {
  return !a.memory[t].end || a.memory[t].visits.length < 20;
}
/**
 * Testing aid: fills responses so a tester can submit an attempt with every answer correct, about half correct,
 * a simple rotating pattern, or nothing answered. Locked memory-recall questions are filled too.
 */
export function autofillResponses(a: Attempt, qs: Question[], mode: "correct" | "partial" | "sample" | "blank" | "random") {
  const responses: Attempt["responses"] = {};
  for (const [index, id] of a.order.entries()) {
    const q = qs.find(x => x.id === id)!;
    if (mode === "blank") continue;
    if (mode === "random") {
      // Random choice; typed answers get a random number or word. Never looks at the answer key.
      const options = a.options[id];
      const answer = options.length ? pick(options)
        : q.memory === "word" ? pick(["market", "policy", "growth", "credit", "asset"]) : String(10 + Math.floor(Math.random() * 90000));
      responses[id] = { ...blankResponse(), answer };
      continue;
    }
    // The sample pattern keeps answers the tester already gave; the other modes replace every answer.
    if (mode === "sample" && a.responses[id]?.answer.trim()) {
      responses[id] = a.responses[id];
      continue;
    }
    const key = q.memory ? a.memory[q.memory].value : keyFor(q, a);
    const options = a.options[id];
    const wrong = options.length ? options.find(o => o !== key)! : q.memory === "word" ? "sample" : "42";
    const answer = mode === "correct" || (mode === "partial" && index % 2 === 0) ? key
      : mode === "partial" ? wrong
        : options.length ? options[index % options.length] : q.memory === "word" ? "sample" : "42";
    responses[id] = { ...blankResponse(), answer };
  }
  return responses;
}
