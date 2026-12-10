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

export const baseCourseFee = 200_000;

function isPercentage(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 0 && value <= 100;
}

export function academicDiscount(
  school10: number | undefined,
  school12: number | undefined,
  cgpa: number | undefined,
  scale: number | undefined,
) {
  if (!isPercentage(school10) || !isPercentage(school12) ||
      Number(school10.toFixed(2)) !== school10 || Number(school12.toFixed(2)) !== school12 ||
      cgpa === undefined || !Number.isFinite(cgpa) || cgpa < 0 ||
      scale === undefined || !Number.isFinite(scale) || scale <= 0 || cgpa > scale) return;

  const graduationPercentage = cgpa / scale * 100;
  const academicAverage = (school10 + school12 + graduationPercentage) / 3;
  // Keep inclusive boundaries inclusive when floating-point arithmetic lands a tiny amount below.
  const tierAverage = academicAverage + Number.EPSILON * academicAverage;
  const discount = academicDiscountBands.find(band => tierAverage >= band.minimum)?.rate ?? 0;
  const discountAmount = baseCourseFee * discount / 100;
  return { academicAverage, graduationPercentage, discount, discountAmount, finalFee: baseCourseFee - discountAmount };
}

export type AcademicDiscount = NonNullable<ReturnType<typeof academicDiscount>>;

export const academicDiscountBands = [
  { minimum: 90, label: "90–100%", rate: 40 },
  { minimum: 80, label: "80% to below 90%", rate: 30 },
  { minimum: 70, label: "70% to below 80%", rate: 20 },
  { minimum: 60, label: "60% to below 70%", rate: 10 },
  { minimum: 0, label: "Below 60%", rate: 0 },
] as const;

export interface EnrollmentReview {
  students: {
    name: string;
    rollNumber: string;
    class10: number | null;
    class12: number | null;
    undergraduate: { cgpa: number | null; scale: number | null };
    mba: { cgpa: number | null; scale: number | null };
    discount: AcademicDiscount | null;
  }[];
  nextCursor: string | null;
}
