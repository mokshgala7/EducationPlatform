import { z } from "zod";

export const graduationConversion = z.object({
  university: z.string().trim().min(1).max(160),
  scale: z.number().finite().positive(),
  minimumCGPA: z.number().finite().nonnegative().optional(),
  factor: z.number().finite().positive(),
  offset: z.number().finite().default(0),
}).strict().refine(rule => (rule.minimumCGPA ?? 0) <= rule.scale);

export type GraduationConversion = z.infer<typeof graduationConversion>;

export function convertGraduation(
  rule: GraduationConversion | undefined,
  cgpa: number | undefined,
  scale: number | undefined,
) {
  if (!rule || cgpa === undefined || !Number.isFinite(cgpa) || scale !== rule.scale ||
      cgpa < (rule.minimumCGPA ?? 0) || cgpa > rule.scale) return;
  const percentage = cgpa * rule.factor + rule.offset;
  return isPercentage(percentage) ? percentage : undefined;
}

function isPercentage(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 0 && value <= 100;
}

export interface EnrollmentReview {
  students: {
    name: string;
    rollNumber: string;
    class10: number | null;
    class12: number | null;
    undergraduate: { cgpa: number | null; scale: number | null };
    mba: { cgpa: number | null; scale: number | null };
  }[];
  nextCursor: string | null;
}
