import type { Stage4Report, WebinarDecision } from "@bfsi/validation";
import { webinarCriteria } from "./webinarConfig";

type EligibilityInputs = Pick<Stage4Report, "answered" | "judgement" | "competencies" | "confidence">;

export function webinarDecision({ answered, judgement, competencies, confidence }: EligibilityInputs): WebinarDecision {
  const { requiredAnswers, overallMinimum, competencyMinimums } = webinarCriteria;
  const checks = [
    { name: "Overall situational judgement", score: judgement.score, maximum: judgement.maximum, minimum: overallMinimum },
    ...Object.entries(competencyMinimums).map(([name, minimum]) => {
      const competency = competencies.find(item => item.name === name);
      if (!competency) throw new Error(`Missing Stage 4 competency: ${name}`);
      return { name, score: competency.score, maximum: competency.maximum, minimum };
    }),
  ];
  const missing = requiredAnswers - answered;
  const reasons = missing > 0
    ? [`${missing} required ${missing === 1 ? "question is" : "questions are"} unanswered.`]
    : checks.filter(check => check.score === null || check.score < check.minimum)
      .map(check => `${check.name} requires at least ${check.minimum}/${check.maximum} (scored ${check.score ?? "unavailable"}).`);
  return {
    status: missing > 0 ? "Assessment Incomplete" : reasons.length ? "Not Eligible for Webinar" : "Eligible for Webinar",
    requiredAnswers, checks, reasons, lowResponseConfidence: confidence.band === "Low",
  };
}
