import type { Stage4Report, Stage4Score } from "@bfsi/validation";
import { behaviourDimensions, competencies, traits, type BankQuestion } from "./bank";

export type Answers = Record<string, { optionId: string; activeMs: number | null }>;
export interface Timing {
  startedAt: number;
  endedAt: number;
}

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
    const total = values.reduce((acc, v) => acc + v, 0);
    // On 1-based scales the lowest keyed value represents zero earned credit.
    const score = sum ? total : group.length ? (total + group.length - values.length) / group.length : null;
    return { name, maximum, score, answered: values.length,
      questions: group.length, band: complete ? band(score!) : "Incomplete" };
  });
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
