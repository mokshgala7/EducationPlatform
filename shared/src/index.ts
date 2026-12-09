import { z } from "zod";

export const college =
  "Shri Bhagubhai Mafatlal Polytechnic And College of Engineering";
const requiredNumber = (message: string) =>
  z.number({ required_error: message, invalid_type_error: message }).finite();
const percent = requiredNumber("Enter a percentage.")
  .min(0, "Enter 0 to 100.")
  .max(100, "Enter 0 to 100.")
  .refine((n) => Number(n.toFixed(2)) === n, "Use up to two decimal places.");
const optionalNumber = z.number().finite().nullish();

export const submission = z
  .object({
    fullName: z.string().trim().min(1, "Enter your full name.").max(160),
    rollNumber: z
      .string()
      .trim()
      .min(1, "Enter your roll number.")
      .max(80)
      .regex(
        /^[\p{L}\p{N}][\p{L}\p{N} ._/-]*$/u,
        "Use an institutional roll number.",
      ),
    class10Percentage: percent,
    class11Percentage: percent,
    class12Percentage: percent,
    undergraduateCompleted: z.boolean(),
    mbaCompleted: z.boolean(),
    undergraduateCGPA: optionalNumber,
    undergraduateCGPAScale: optionalNumber,
    mbaCGPA: optionalNumber,
    mbaCGPAScale: optionalNumber,
  })
  .strict()
  .superRefine((s, ctx) => {
    const issue = (key: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [key], message });
    if (s.mbaCompleted && !s.undergraduateCompleted)
      issue(
        "mbaCompleted",
        "Confirm undergraduate completion before adding an MBA.",
      );
    for (const degree of ["undergraduate", "mba"] as const) {
      const cgpa = s[`${degree}CGPA`],
        scale = s[`${degree}CGPAScale`];
      if (!s[`${degree}Completed`]) {
        if (cgpa != null || scale != null)
          issue(
            `${degree}Completed`,
            "Remove grades for an incomplete degree.",
          );
        continue;
      }
      if (scale == null || scale <= 0)
        issue(`${degree}CGPAScale`, "Enter a positive grading scale.");
      if (cgpa == null || cgpa < 0 || (scale != null && cgpa > scale))
        issue(
          `${degree}CGPA`,
          "Enter a CGPA from zero to the grading scale maximum.",
        );
    }
  });
export type Submission = z.infer<typeof submission>;
export * from "./assessment";
export * from "./stage3";
