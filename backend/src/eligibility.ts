import { z } from "zod";
import type { Submission } from "@bfsi/validation";

const minimum = z.number().min(0).max(100).optional();
const degreeRule = z
  .object({ minimum: z.number().nonnegative(), scale: z.number().positive() })
  .strict()
  .refine((r) => r.minimum <= r.scale);
const rulesSchema = z
  .object({
    degreeScalePercentage: minimum,
    version: z.string().trim().min(1),
    class10Percentage: minimum,
    class11Percentage: minimum,
    class12Percentage: minimum,
    undergraduateRequired: z.boolean().optional(),
    mbaRequired: z.boolean().optional(),
    undergraduateCGPA: degreeRule.optional(),
    mbaCGPA: degreeRule.optional(),
  })
  .strict()
  .refine((r) =>
    Object.entries(r).some(
      ([k, v]) => k !== "version" && v !== false && v !== undefined,
    ),
  );
const standardRules = {
  version: "academic-75-ug-v2",
  class10Percentage: 75, class11Percentage: 75, class12Percentage: 75,
  degreeScalePercentage: 75,
};
export function configure(mode = "academic", raw?: string) {
  if (mode === "prototype") return { mode } as const;
  if (mode !== "academic") throw Error("Invalid screening mode");
  return { mode, rules: {...rulesSchema.parse(raw === undefined ? standardRules : JSON.parse(raw)), undergraduateRequired:true} } as const;
}
export function evaluate(s: Submission, config: ReturnType<typeof configure>) {
  const reasons: string[] = [];
  if (config.mode === "prototype")
    return {
      status: "completed",
      screeningMode: "prototype",
      academicEligibility: s.undergraduateCompleted ? "not_evaluated" : "ineligible",
      eligibilityReasons: s.undergraduateCompleted ? [] : ["Undergraduate completion is required."],
      ruleVersion: "prototype-ug-2",
      canProceedToStage2: s.undergraduateCompleted,
    };
  const r = config.rules;
  for (const level of [10, 11, 12] as const) {
    const k = `class${level}Percentage` as const;
    if (r[k] !== undefined && s[k] < r[k])
      reasons.push(`Class ${level} requires at least ${r[k]}%.`);
  }
  for (const d of ["undergraduate", "mba"] as const) {
    const label = d === "mba" ? "MBA" : "Undergraduate";
    if (r[`${d}Required`] && !s[`${d}Completed`])
      reasons.push(`${label} completion is required.`);
    if (r.degreeScalePercentage !== undefined && s[`${d}Completed`]) {
      const scale = s[`${d}CGPAScale`]!;
      const cutoff = scale * (r.degreeScalePercentage / 100);
      if (s[`${d}CGPA`]! < cutoff)
        reasons.push(`${label} CGPA requires at least ${cutoff} on the ${scale}-point scale (${r.degreeScalePercentage}%).`);
    }
    const rule = r[`${d}CGPA`];
    if (rule && s[`${d}Completed`]) {
      if (rule.scale !== s[`${d}CGPAScale`])
        throw new Error("UNSUPPORTED_SCALE");
      if (s[`${d}CGPA`]! < rule.minimum)
        reasons.push(
          `${label} CGPA requires at least ${rule.minimum} on the ${rule.scale}-point scale.`,
        );
    }
  }
  return {
    status: "completed",
    screeningMode: "academic",
    academicEligibility: reasons.length ? "ineligible" : "eligible",
    eligibilityReasons: reasons,
    ruleVersion: r.version,
    canProceedToStage2: !reasons.length,
  };
}

export function requirements(config: ReturnType<typeof configure>): string[] {
  if (config.mode === "prototype") return ["Undergraduate completion is required in prototype mode."];
  const r = config.rules;
  const lines: string[] = [];
  for (const n of [10, 11, 12] as const) {
    const min = r[`class${n}Percentage`];
    if (min !== undefined) lines.push(`Class ${n}: at least ${min}%.`);
  }
  if (r.degreeScalePercentage !== undefined)
    lines.push(`Each completed undergraduate or MBA degree: at least ${r.degreeScalePercentage}% of its maximum CGPA.`);
  for (const d of ["undergraduate", "mba"] as const) {
    const label = d === "mba" ? "MBA" : "Undergraduate";
    if (r[`${d}Required`]) lines.push(`${label} completion is required.`);
    const rule = r[`${d}CGPA`];
    if (rule) lines.push(`${label} CGPA: at least ${rule.minimum} on a ${rule.scale}-point scale when completed.`);
  }
  return lines;
}
