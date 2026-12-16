import type { Stage4Report, Stage4Score } from "@bfsi/validation";
import { behaviourDimensions, competencies, traits, type BankQuestion } from "./bank";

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
    // Attention checks are plain statements everyone answers the same way: any answer on the expected side passes.
    const onExpectedSide = !q.expected ? true : q.expected >= 4 ? response >= 4 : q.expected <= 2 ? response <= 2 : response === q.expected;
    if (!onExpectedSide) deductions.push({ check: `Attention check ${q.id}`, points: 20 });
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

/** Descriptive Stage 4 profile. Competency scoring for the final report is done by the unified engine. */
export function stage4Report(bank: BankQuestion[][], answers: Answers, timing: Timing[], bankVersion = "unknown"): Stage4Report {
  const [personality, quality, judgement, career] = bank;
  const competencyNames = competencies.filter(name => judgement.some(q => q.measure === name));
  const competencyScores = scores(judgement, answers, competencyNames, 0, score => score.toFixed(0), true)
    .map(c => ({ ...c, maximum: 3 * c.questions, band: c.answered < c.questions ? "Incomplete"
      : performance(c.score! / (3 * c.questions), [7 / 9, 5 / 9, 3 / 9]) }));
  const total = competencyScores.reduce((sum, c) => sum + (c.score ?? 0), 0);
  const answeredJudgement = competencyScores.reduce((sum, c) => sum + c.answered, 0);
  const maximum = 3 * judgement.length;
  return {
    bankVersion,
    required: bank.flat().length,
    answered: bank.flat().filter(q => answerFor(q, answers)).length,
    personality: scores(personality, answers, traits, 5,
      value => value < 2.5 ? "Low" : value < 3.5 ? "Average" : "High"),
    confidence: confidenceFor(personality, quality, answers, timing),
    judgement: { name: "Total", score: total, maximum,
      band: answeredJudgement === judgement.length ? performance(total / maximum, [0.8, 0.6, 0.4]) : "Incomplete",
      answered: answeredJudgement, questions: judgement.length },
    competencies: competencyScores,
    redFlags: judgement.filter(q => competencies.slice(0, 2).includes(q.measure) && scoreFor(q, answers) === 0).length,
    behaviour: scores(career, answers, behaviourDimensions.filter(name => career.some(q => q.measure === name)), 4,
      value => value <= 1.5 ? "Low" : value >= 3.5 ? "High" : "Moderate"),
  };
}
export function publicQuestion({ id, text, options }: BankQuestion) {
  return { id, text, options: options.map(({ id, text }) => ({ id, text })) };
}
