import { randomInt } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { stage4Sections, type Stage4Question } from "@bfsi/validation";
import { ExamError } from "../assessment/store";
import { applyStage4Edits } from "./edits";

export const traitCodes = { H: "Honesty–Humility", E: "Emotionality", X: "Extraversion",
  A: "Agreeableness", C: "Conscientiousness", O: "Openness to Experience" } as const;
export const traits = Object.values(traitCodes);
export const competencies = ["Ethics & Integrity", "Compliance & Risk", "Customer Handling", "Accountability",
  "Decision-making under Pressure", "Independent Working", "Initiative", "Adaptability", "Team Orientation", "Collaboration"];
export const behaviourDimensions = ["Career Ambition", "Eagerness to Learn", "Independent Working", "Initiative",
  "Adaptability", "Team Orientation", "Collaboration"];
export const syntheticVersion = "synthetic-demo";

export interface BankQuestion extends Stage4Question {
  options: (Stage4Question["options"][number] & { score: number | null })[];
  measure: string;
  explanation: string;
  trait?: keyof typeof traitCodes;
  facet?: string;
  parameter?: string;
  reverse?: boolean;
  expected?: number;
  pair?: { id: string; opposite: boolean };
  idealised?: boolean;
}
export interface Stage4Bank {
  version: string;
  internal: boolean;
  sections: BankQuestion[][];
}

const label = z.string().trim().min(1);
const option = z.object({ key: z.enum(["A", "B", "C", "D"]), text: label, score: z.number().int() });
const schema = z.object({
  version: z.string().regex(/^stage4-r3-/),
  metadata: z.object({ reverseCount: z.number().int(), totalQuestions: z.literal(93), totalMinutes: z.literal(35) }).passthrough(),
  scale: label.array().length(5),
  section_A: z.object({
    id: z.string().regex(/^A\d{2}$/), trait: label, traitCode: z.enum(["H", "E", "X", "A", "C", "O"]),
    facet: label, keyed: z.enum(["+", "-"]), reverse: z.boolean(), text: label, source: label,
  }).array().length(60),
  section_B: z.object({
    id: z.string().regex(/^Q[1-8]$/), type: z.enum(["Idealised responding", "Attention check", "Consistency pair"]),
    text: label, expected: z.number().int().min(1).max(5).optional(),
    pairWith: z.string().regex(/^A\d{2}$/).optional(), relation: z.enum(["same", "opposite"]).optional(),
  }).array().length(8),
  section_C: z.object({
    id: z.string().regex(/^S\d{1,2}$/), competency: z.enum(competencies as [string, ...string[]]), parameter: z.string().regex(/^P\d{2}$/),
    scenario: label, options: option.array().length(4), explanation: label,
  }).array().length(15),
  section_D: z.object({
    id: z.string().regex(/^K\d{1,2}$/), dimension: z.enum(behaviourDimensions as [string, ...string[]]), parameter: z.string().regex(/^P\d{2}$/),
    question: label, options: option.array().length(4),
  }).array().length(10),
});
const scaleOptions = (scale: readonly string[]) =>
  scale.map((text, index) => ({ id: String(index + 1), text, score: index + 1 }));
const keyedOptions = (options: z.infer<typeof option>[]) => options.map(({ key, ...rest }) => ({ id: key, ...rest }));

/** Validates the Revision 3 bank (public-domain IPIP–HEXACO selection plus redesigned Sections B–D). */
export function parseStage4Bank(input: unknown): Stage4Bank {
  const raw = schema.parse(input);
  const ids = [raw.section_A, raw.section_B, raw.section_C, raw.section_D].every((items, section) =>
    items.every((q, i) => q.id === ["A", "Q", "S", "K"][section] + (section === 0 ? String(i + 1).padStart(2, "0") : String(i + 1))));
  const aIds = new Set(raw.section_A.map(q => q.id));
  const texts = new Set(raw.section_A.map(q => q.text.toLowerCase()));
  const validB = raw.section_B.every(q => {
    if (q.id === "Q4" || q.id === "Q5") return q.type === "Attention check" && q.expected === (q.id === "Q4" ? 4 : 1);
    if (["Q6", "Q7", "Q8"].includes(q.id)) return q.type === "Consistency pair" && !!q.pairWith && aIds.has(q.pairWith) && !!q.relation;
    return q.type === "Idealised responding";
  });
  if (!ids || !validB || texts.size !== 60 ||
      raw.section_A.some(q => q.reverse !== (q.keyed === "-")) ||
      raw.section_A.filter(q => q.reverse).length !== raw.metadata.reverseCount ||
      Object.keys(traitCodes).some(code => raw.section_A.filter(q => q.traitCode === code).length !== 10) ||
      Object.keys(traitCodes).some(code => new Set(raw.section_A.filter(q => q.traitCode === code).map(q => q.facet)).size !== 4) ||
      !raw.section_C.every(q => q.options.map(o => o.score).sort().join() === "0,1,2,3") ||
      !raw.section_D.every(q => q.options.map(o => o.score).join() === "1,2,3,4") ||
      [...raw.section_C, ...raw.section_D].some(q => new Set(q.options.map(o => o.key)).size !== 4))
    throw new Error("Stage 4 question bank has an invalid scoring blueprint.");
  return {
    version: raw.version,
    internal: true,
    sections: [
      raw.section_A.map(q => ({
        id: q.id, text: q.text, options: scaleOptions(raw.scale), measure: traitCodes[q.traitCode], trait: q.traitCode,
        facet: q.facet, reverse: q.reverse, explanation: "Descriptive personality statement (IPIP–HEXACO).",
      })),
      raw.section_B.map(q => ({
        id: q.id, text: q.text, options: scaleOptions(raw.scale), measure: q.type,
        idealised: q.type === "Idealised responding", expected: q.expected,
        pair: q.pairWith ? { id: q.pairWith, opposite: q.relation === "opposite" } : undefined,
        explanation: "Response-quality check. It is not scored.",
      })),
      raw.section_C.map(q => ({
        id: q.id, text: q.scenario, options: keyedOptions(q.options), measure: q.competency, parameter: q.parameter, explanation: q.explanation,
      })),
      raw.section_D.map(q => ({
        id: q.id, text: q.question, options: keyedOptions(q.options), measure: q.dimension, parameter: q.parameter,
        explanation: "Describes typical professional behaviour.",
      })),
    ],
  };
}

const sampleScale = ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"];
const contexts = ["planning a project", "working with new colleagues", "joining a meeting",
  "finishing a routine assignment", "learning a new process", "handling a deadline",
  "giving a team update", "solving a service issue", "starting a new role", "reviewing prior work"];
const habits = ["share credit fairly", "seek emotional support", "start conversations",
  "look for a compromise", "double-check details", "try an unfamiliar approach"];

/** Synthetic questionnaire used only when the private Revision 3 bank is unavailable. It is never classified. */
function demoBank(): Stage4Bank {
  const codes = Object.keys(traitCodes) as (keyof typeof traitCodes)[];
  const personality = contexts.flatMap((context, i) => codes.map((code, j) => {
    const index = i * codes.length + j;
    const reverse = index % 2 === 0 && index !== 58;
    return {
      id: "A" + String(index + 1).padStart(2, "0"),
      text: `When ${context}, I ${reverse ? "rarely" : "usually"} ${habits[j]}.`,
      options: scaleOptions(sampleScale), measure: traitCodes[code], trait: code, reverse,
      explanation: "Illustrative item for the demo questionnaire.",
    };
  }));
  const quality = [
    "I have handled every project without a mistake.", "I always have the ideal response to criticism.",
    "I have stayed organised in every situation.", "I would rather be paid on time than late.",
    "I have personally visited every country in the world.",
    ...[1, 9, 44].map(i => personality[i].text.replace("I ", "In general, I ")),
  ].map((text, i) => {
    const expected = i === 3 ? 4 : i === 4 ? 1 : undefined;
    const pair = i >= 5 ? { id: personality[[1, 9, 44][i - 5]].id, opposite: false } : undefined;
    const measure = expected ? "Attention check" : pair ? "Consistency pair" : "Idealised responding";
    return { id: "Q" + (i + 1), text, options: scaleOptions(sampleScale), measure,
      expected, idealised: i < 3, pair, explanation: "Illustrative response-quality check." };
  });
  const sjtPlan = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 6, 7, 8, 9];
  const judgement = sjtPlan.map((c, i) => ({
    id: "S" + (i + 1), text: `Illustrative ${competencies[c].toLowerCase()} scenario ${i + 1}. What would you do?`,
    measure: competencies[c],
    options: ["Act through the approved process and keep the right people informed.", "Act, but leave the outcome undocumented.",
      "Wait for someone else to decide.", "Ignore the issue and continue as usual."]
      .map((text, n) => ({ id: "ABCD"[n], text, score: 3 - n })),
    explanation: "Illustrative demo item.",
  }));
  const dPlan = [0, 0, 0, 1, 1, 2, 3, 4, 5, 6];
  const career = dPlan.map((d, i) => ({
    id: "K" + (i + 1), text: `Illustrative ${behaviourDimensions[d].toLowerCase()} question ${i + 1}.`, measure: behaviourDimensions[d],
    explanation: "Illustrative demo item.",
    options: ["Rarely", "Sometimes", "Often", "Almost always"].map((text, n) => ({ id: "ABCD"[n], text, score: n + 1 })),
  }));
  return { version: syntheticVersion, internal: false, sections: [personality, quality, judgement, career] };
}

export function stage4BankPath() {
  return process.env.STAGE4_BANK_PATH || resolve(__dirname, "../../private/stage4-bank-r3.json");
}
/** True when the private Revision 3 bank is installed; otherwise the synthetic demo is used. */
export function stage4BankAvailable() {
  return existsSync(stage4BankPath());
}
function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
/** The bank in its original order with administrator edits applied (used by the admin question editor). */
export function stage4BankForEditing(internal = stage4BankAvailable()): Stage4Bank {
  const bank = internal ? parseStage4Bank(JSON.parse(readFileSync(stage4BankPath(), "utf8"))) : demoBank();
  return { ...bank, sections: bank.sections.map(section => section.map(applyStage4Edits)) };
}
/**
 * Loads the active bank for one student: the questions of every section are shuffled, and so are the answer
 * options of the multiple-choice sections (C and D). The five-point rating scale of Sections A and B keeps its
 * natural order (Strongly disagree … Strongly agree).
 */
export function stage4Bank(internal = stage4BankAvailable()): Stage4Bank {
  try {
    const bank = stage4BankForEditing(internal);
    return {
      ...bank,
      sections: stage4Sections.map((_, i) =>
        shuffle(bank.sections[i]).map(q => i >= 2 ? { ...q, options: shuffle(q.options) } : q)),
    };
  } catch {
    throw new ExamError(503, "The Stage 4 question bank is unavailable.");
  }
}
