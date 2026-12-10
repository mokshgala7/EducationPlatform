import type { Submission } from "@bfsi/validation";

export const openEnrollmentVersion = "open-stage2-v1";
export const enrolledStage1 = { "screening.stage1.status": "completed" };

export function configure(mode = "academic", _legacyRules?: string) {
  if (mode !== "prototype" && mode !== "academic") throw Error("Invalid screening mode");
  return { mode };
}

export function evaluate(_submission: Submission, config: ReturnType<typeof configure>) {
  return {
    status: "completed",
    screeningMode: config.mode,
    academicEligibility: "not_evaluated",
    eligibilityReasons: [],
    ruleVersion: openEnrollmentVersion,
    canProceedToStage2: true,
  };
}
