import { webinarDecision } from "./webinar";
import type { Stage4Report, Stage4Score } from "@bfsi/validation";
import { careerNames, competencies, traits, type BankQuestion } from "./bank";

export type Answers = Record<string, { optionId: string; activeMs: number | null }>;
export interface Timing {
  startedAt: number;
  endedAt: number;
}

const average = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const performance = (value: number, [strong, good, developing]: number[]) =>
  value >= strong ? "Strong" : value >= good ? "Good" : value >= developing ? "Developing" : "Needs development";

function answerFor(q: BankQuestion, answers: Answers) {
  return q.options.find(o => o.id === answers[q.id]?.optionId);
}
function scoreFor(q: BankQuestion, answers: Answers) {
  return answerFor(q, answers)?.score ?? null;
}
function scores(
  questions: BankQuestion[], answers: Answers, names: string[], maximum: number,
  band: (value: number) => string, sum = false,
): Stage4Score[] {
  return names.map(name => {
    const group = questions.filter(q => q.measure === name);
    const values = group.flatMap(q => {
      const score = scoreFor(q, answers);
      return score === null ? [] : [q.reverse ? 6 - score : score];
    });
    const complete = values.length === group.length && values.length > 0;
    const score = sum
      ? values.reduce((total, v) => total + v, 0)
      : complete ? average(values) : null;
    return { name, maximum, score, answered: values.length,
      questions: group.length, band: complete ? band(score!) : "Incomplete" };
  });
}

function confidenceFor(
  personality: BankQuestion[], quality: BankQuestion[], answers: Answers, timing: Timing[],
): Stage4Report["confidence"] {
  const items = [...personality, ...quality];
  const deductions: Stage4Report["confidence"]["deductions"] = [];
  const unavailable: string[] = [];
  for (const q of quality) {
    const response = scoreFor(q, answers);
    if (response === null) {
      unavailable.push(`Response check ${q.id} (unanswered)`);
      continue;
    }
    if (q.expected && q.expected !== response) deductions.push({ check: `Attention check ${q.id}`, points: 20 });
    if (q.idealised && response >= 4)
      deductions.push({ check: `Idealised response ${q.id}`, points: response === 5 ? 8 : 4 });
    if (q.pair) {
      const paired = personality.find(item => item.id === q.pair!.id)!;
      const other = scoreFor(paired, answers);
      if (other === null) {
        unavailable.push(`Consistency pair ${q.id} (unanswered)`);
        continue;
      }
      const gap = Math.abs(q.pair.opposite ? response + other - 6 : response - other);
      if (gap >= 2) deductions.push({ check: `Consistency pair ${q.id}`, points: gap >= 3 ? 10 : 4 });
    }
  }
  let longest = 0, run = 0, previous: number | null = null;
  const responses: number[] = [];
  const active: number[] = [];
  for (const q of items) {
    const value = scoreFor(q, answers);
    run = value === null ? 0 : value === previous ? run + 1 : 1;
    longest = Math.max(longest, run);
    previous = value;
    if (value === null) continue;
    responses.push(value);
    const ms = answers[q.id]?.activeMs;
    if (ms !== null && ms !== undefined) active.push(ms);
  }
  if (longest >= 12) deductions.push({ check: "Consecutive identical responses", points: longest >= 20 ? 20 : 10 });
  if (responses.length) {
    if (responses.filter(v => v === 1 || v === 5).length / responses.length > .8)
      deductions.push({ check: "More than 80% extreme responses", points: 10 });
    if (responses.filter(v => v === 3).length / responses.length > .5)
      deductions.push({ check: "More than 50% neutral responses", points: 10 });
  } else unavailable.push("Response patterns (unanswered)");
  if (active.length && active.length === responses.length) {
    active.sort((a, b) => a - b);
    const median = (active[Math.floor((active.length - 1) / 2)] + active[Math.floor(active.length / 2)]) / 2;
    if (median < 2_000) deductions.push({ check: "Median active answering time below 2 seconds", points: 10 });
  } else unavailable.push("Median active answering time");
  if (timing.length >= 2 && responses.length === items.length) {
    if (timing[1].endedAt - timing[0].startedAt < 240_000)
      deductions.push({ check: "Sections A and B completed in under 4 minutes", points: 10 });
  } else unavailable.push("Complete elapsed time for Sections A and B");

  const score = responses.length ? Math.max(0, 100 - deductions.reduce((sum, d) => sum + d.points, 0)) : null;
  return { answered: responses.length, score, band: score === null ? "Unavailable" : score >= 80 ? "High" : score >= 60 ? "Moderate" : "Low",
    deductions, unavailable };
}

export function stage4Report(bank: BankQuestion[][], answers: Answers, timing: Timing[]): Stage4Report {
  const [personality, quality, judgement, career] = bank;
  const competencyScores = scores(judgement, answers, competencies, 9, score => performance(score, [7, 5, 3]), true);
  const total = competencyScores.reduce((sum, c) => sum + c.score!, 0);
  const answeredJudgement = competencyScores.reduce((sum, c) => sum + c.answered, 0);
  const preference = (code: "PREF_SECTOR" | "PREF_ROLE") => {
    const q = career.find(item => item.careerCode === code)!;
    return answerFor(q, answers)?.text ?? null;
  };
  const report = {
    answered: bank.flat().filter(q => answerFor(q, answers)).length,
    personality: scores(personality, answers, traits, 5,
      value => value < 2.5 ? "Low" : value < 3.5 ? "Average" : "High"),
    confidence: confidenceFor(personality, quality, answers, timing),
    judgement: { name: "Total", score: total, maximum: 45,
      band: answeredJudgement === judgement.length ? performance(total, [36, 27, 18]) : "Incomplete",
      answered: answeredJudgement, questions: judgement.length },
    competencies: competencyScores,
    redFlags: judgement.filter(q => competencies.slice(0, 2).includes(q.measure) && scoreFor(q, answers) === 0).length,
    career: scores(career, answers, ["G", "E", "S", "R", "L"].map(key => careerNames[key as keyof typeof careerNames]), 4,
      value => value <= 1.5 ? "Low" : value >= 3.5 ? "High" : "Moderate"),
    sector: preference("PREF_SECTOR"),
    role: preference("PREF_ROLE"),
  };
  return { ...report, webinarEligibility: webinarDecision(report) };
}
export function publicQuestion({ id, text, options }: BankQuestion) {
  return { id, text, options: options.map(({ id, text }) => ({ id, text })) };
}
