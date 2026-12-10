import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { stage4Sections, type Stage4Question } from "@bfsi/validation";
import { ExamError } from "../assessment/store";

export const traits = ["Honesty–Humility", "Emotionality", "Extraversion",
  "Agreeableness", "Conscientiousness", "Openness to Experience"];
export const competencies = ["Ethics & Integrity", "Compliance & Risk", "Customer Handling",
  "Accountability", "Decision-making under Pressure"];
export const careerNames = {
  G: "Growth Drive", E: "Entrepreneurial Orientation", S: "Stability Preference",
  R: "Risk Appetite", L: "Long-term Commitment",
  PREF_SECTOR: "Preferred BFSI sector", PREF_ROLE: "Preferred professional role",
};
export interface BankQuestion extends Stage4Question {
  options: (Stage4Question["options"][number] & { score: number | null })[];
  measure: string;
  explanation: string;
  reverse?: boolean;
  expected?: number;
  pair?: { id: string; opposite: boolean };
  idealised?: boolean;
  careerCode?: keyof typeof careerNames;
}

const label = z.string().trim().min(1);
const identifier = z.string().regex(/^[AQSK]\d{1,2}$/);
const likert = label.array().length(5);
const option = z.object({ key: z.string().regex(/^[A-F]$/), text: label, score: z.number().int().nullable() });
const schema = z.object({
  metadata: z.object({ sets: z.literal(1), official_reverse_count: z.literal(29) }),
  section_A: z.object({
    id: identifier, trait: label, text: label, scale: likert, reverse: z.boolean(),
  }).array().length(60),
  section_B: z.object({
    id: identifier, type: z.enum(["Idealised responding", "Attention check", "Consistency pair"]),
    text: label, scale: likert, rule: label, expected: z.number().int().min(1).max(5).optional(),
    pair_with: identifier.optional(), relation: z.enum(["same", "opposite"]).optional(),
  }).array().length(8),
  section_C: z.object({
    id: identifier, competency: label, scenario: label,
    options: option.array().length(4), explanation: label,
  }).array().length(15),
  section_D: z.object({
    id: identifier, dimension_code: z.enum(["G", "E", "S", "R", "L", "PREF_SECTOR", "PREF_ROLE"]),
    question: label, options: option.array().min(4).max(6),
  }).array().length(10),
});
const scaleOptions = (scale: string[]) =>
  scale.map((text, index) => ({ id: String(index + 1), text, score: index + 1 }));
const keyedOptions = (options: z.infer<typeof option>[]) =>
  options.map(({ key, ...rest }) => ({ id: key, ...rest }));
const formatTrait = (value: string) => ({
  "Honesty-Humility": "Honesty–Humility", Openness: "Openness to Experience",
})[value] ?? value;

export function parseStage4Bank(input: unknown): BankQuestion[][] {
  const raw = schema.parse(input);
  const checks: Record<string, [string, string]> = {
    Q6: ["A02", "same"], Q7: ["A10", "opposite"], Q8: ["A45", "opposite"],
  };
  const source = [raw.section_A, raw.section_B, raw.section_C, raw.section_D];
  const validIds = source.every((items, section) =>
    items.every((q, i) => q.id === ["A", "Q", "S", "K"][section] +
      (section === 0 ? String(i + 1).padStart(2, "0") : String(i + 1))));
  const validB = raw.section_B.every(q => {
    if (q.id === "Q4" || q.id === "Q5")
      return q.type === "Attention check" && q.expected === (q.id === "Q4" ? 4 : 1);
    if (checks[q.id]) return q.type === "Consistency pair" &&
      q.pair_with === checks[q.id][0] && q.relation === checks[q.id][1];
    return q.type === "Idealised responding";
  });
  const careerCounts = { G: 2, E: 2, S: 1, R: 2, L: 1, PREF_SECTOR: 1, PREF_ROLE: 1 };
  if (!validIds || !validB || raw.section_A.filter(q => q.reverse).length !== 29 ||
      !traits.every(trait => raw.section_A.filter(q => formatTrait(q.trait) === trait).length === 10) ||
      !competencies.every(name => raw.section_C.filter(q => q.competency === name).length === 3) ||
      !raw.section_C.every(q => q.options.map(o => o.score).sort().join() === "0,1,2,3") ||
      !Object.entries(careerCounts).every(([key, count]) =>
        raw.section_D.filter(q => q.dimension_code === key).length === count) ||
      !raw.section_D.every(q => q.dimension_code.startsWith("PREF")
        ? q.options.every(o => o.score === null) : q.options.map(o => o.score).join() === "1,2,3,4") ||
      [...raw.section_C, ...raw.section_D].some(q =>
        new Set(q.options.map(o => o.key)).size !== q.options.length))
    throw new Error("Stage 4 question bank has an invalid scoring blueprint.");

  return [
    raw.section_A.map(q => ({
      id: q.id, text: q.text, options: scaleOptions(q.scale), measure: formatTrait(q.trait),
      reverse: q.reverse, explanation: "This statement contributes to a descriptive personality dimension.",
    })),
    raw.section_B.map(q => ({
      id: q.id, text: q.text, options: scaleOptions(q.scale), measure: q.type,
      idealised: q.type === "Idealised responding", expected: q.expected,
      pair: q.pair_with ? { id: q.pair_with, opposite: q.relation === "opposite" } : undefined,
      explanation: q.rule,
    })),
    raw.section_C.map(q => ({
      id: q.id, text: q.scenario, options: keyedOptions(q.options), measure: q.competency, explanation: q.explanation,
    })),
    raw.section_D.map(q => ({
      id: q.id, text: q.question, options: keyedOptions(q.options), measure: careerNames[q.dimension_code],
      careerCode: q.dimension_code, explanation: "Responses describe stated preferences. There is no universally correct answer.",
    })),
  ];
}

const sampleScale = ["Strongly disagree", "Disagree", "Neutral", "Agree", "Strongly agree"];
const contexts = ["planning a project", "working with new colleagues", "joining a meeting",
  "finishing a routine assignment", "learning a new process", "handling a deadline",
  "giving a team update", "solving a service issue", "starting a new role", "reviewing prior work"];
const habits = ["share credit fairly", "seek emotional support", "start conversations",
  "look for a compromise", "double-check details", "try an unfamiliar approach"];
const samples = [
  ["A colleague offers you credit for shared work", "A supplier sends an unexpected gift", "A referral gives you a conflict of interest"],
  ["A routine identity check is incomplete", "A transaction has unusual supporting details", "A file is about to miss its review deadline"],
  ["A customer is confused by a statement", "A customer asks about a fee", "A customer is unhappy about a delay"],
  ["You spot an error in your own report", "You discover a missed follow-up", "Your handover omits a key detail"],
  ["Two urgent requests come in at once", "The usual escalation contact is unavailable", "A system outage disrupts a queue"],
];
const best = ["Disclose the situation and follow the applicable policy.",
  "Pause and confirm the applicable controls with the responsible team.",
  "Listen, verify the details, and explain the available next steps.",
  "Flag the issue, own the correction, and document the follow-up.",
  "Assess impact, prioritise the urgent risk, and communicate the plan."];

function demoBank(): BankQuestion[][] {
  const personality = contexts.flatMap((context, i) => traits.map((trait, j) => {
    const index = i * traits.length + j;
    const reverse = index % 2 === 0 && index !== 58;
    return {
      id: "A" + String(index + 1).padStart(2, "0"),
      text: `When ${context}, I ${reverse ? "rarely" : "usually"} ${habits[j]}.`,
      options: scaleOptions(sampleScale), measure: trait, reverse,
      explanation: "Illustrative item for the demo questionnaire.",
    };
  }));
  const quality = [
    "I have handled every project without a mistake.", "I always have the ideal response to criticism.",
    "I have stayed organised in every situation.", "For this item, choose Agree.",
    "For this item, choose Strongly disagree.",
    ...[1, 9, 44].map(i => personality[i].text.replace("I ", "In general, I ")),
  ].map((text, i) => {
    const expected = i === 3 ? 4 : i === 4 ? 1 : undefined;
    const pair = i >= 5 ? { id: personality[[1, 9, 44][i - 5]].id, opposite: false } : undefined;
    const measure = expected ? "Attention check" : pair ? "Consistency pair" : "Idealised responding";
    return { id: "Q" + (i + 1), text, options: scaleOptions(sampleScale), measure,
      expected, idealised: i < 3, pair, explanation: "Illustrative response-quality check." };
  });
  const judgement = samples.flatMap((cases, i) => cases.map((scenario, j) => ({
    id: "S" + (i * 3 + j + 1), text: scenario + ". What would you do?",
    measure: competencies[i],
    options: [best[i], "Ask for guidance but leave the issue undocumented.",
      "Defer the issue without confirming ownership.", "Ignore the issue and continue as usual."]
      .map((text, n) => ({ id: "ABCD"[n], text, score: 3 - n })),
    explanation: "Handling the issue directly with appropriate checks and follow-up reduces avoidable risk.",
  })));
  const preferences = [
    ["G", "How much responsibility would you seek in your first year?"],
    ["E", "How interested are you in developing a new product idea?"],
    ["S", "How much do you value predictable income?"],
    ["R", "How comfortable are you with results-based compensation?"],
    ["L", "How interested are you in building a career with one employer?"],
    ["G", "How motivated are you to move into a larger role?"],
    ["E", "How interested are you in starting a small business?"],
    ["R", "How comfortable are you moving into an unfamiliar role?"],
    ["PREF_SECTOR", "Which sector would you explore first?"],
    ["PREF_ROLE", "Which role would you explore first?"],
  ] as const;
  const career = preferences.map(([careerCode, text], i) => ({
    id: "K" + (i + 1), text, measure: careerNames[careerCode], careerCode,
    explanation: "Career responses describe preferences and have no universally correct answer.",
    options: (i === 8 ? ["Banking", "Insurance", "Investments", "Fintech"]
      : i === 9 ? ["Operations", "Risk", "Customer relationships", "Analytics"]
      : ["Very little", "Somewhat", "Quite a bit", "Very much"])
      .map((text, n) => ({ id: "ABCD"[n], text, score: i >= 8 ? null : n + 1 })),
  }));
  return [personality, quality, judgement, career];
}

function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
export function stage4Bank(internal: boolean) {
  try {
    const bank = internal
      ? parseStage4Bank(JSON.parse(readFileSync(process.env.STAGE4_INTERNAL_BANK_PATH!, "utf8")))
      : demoBank();
    return stage4Sections.map((_, i) =>
      (i === 0 ? bank[i] : shuffle(bank[i])).map(q =>
        i === 2 ? { ...q, options: shuffle(q.options) } : q));
  } catch {
    throw new ExamError(503, "The Stage 4 question bank is unavailable.");
  }
}
