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

export const genders = [
  ["female", "Female"], ["male", "Male"], ["non_binary", "Non-binary"], ["prefer_not_to_say", "Prefer not to say"],
] as const;
export const degreeOptions = [["BBA", "BBA"], ["MBA", "MBA"], ["Other", "Other"]] as const;
export const statusOptions = [
  ["student", "Currently studying"], ["graduate_seeking", "Graduated, seeking employment"],
  ["employed", "Employed"], ["self_employed", "Self-employed"], ["other", "Other"],
] as const;
/** Completed years between a YYYY-MM-DD date of birth and a reference date (today by default, in UTC). */
export function ageOn(dateOfBirth: string, today = new Date()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateOfBirth);
  if (!match) return undefined;
  const [y, m, d] = match.slice(1).map(Number);
  const birth = new Date(Date.UTC(y, m - 1, d));
  if (birth.getUTCFullYear() !== y || birth.getUTCMonth() !== m - 1 || birth.getUTCDate() !== d) return undefined;
  const ty = today.getUTCFullYear(), tm = today.getUTCMonth(), td = today.getUTCDate();
  let age = ty - y;
  if (tm < m - 1 || (tm === m - 1 && td < d)) age--;
  return birth.getTime() > today.getTime() ? undefined : age;
}
export const normaliseEmail = (email: string) => email.trim().toLowerCase();
export const mobileDigits = (mobile: string) => mobile.replace(/\D/g, "");
const text = (message: string, max = 120) => z.string({ required_error: message }).trim().min(1, message).max(max);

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
    dateOfBirth: z.string({ required_error: "Enter your date of birth." }).regex(/^\d{4}-\d{2}-\d{2}$/, "Enter your date of birth."),
    gender: z.enum(genders.map(g => g[0]) as [string, ...string[]], { errorMap: () => ({ message: "Select your gender." }) }),
    email: z.string({ required_error: "Enter your email address." }).trim().max(160).email("Enter a valid email address."),
    mobile: z.string({ required_error: "Enter your mobile number." }).trim().max(20)
      .regex(/^\+?[\d\s()-]+$/, "Enter a valid mobile number.")
      .refine(value => { const n = mobileDigits(value).length; return n >= 10 && n <= 15; }, "Enter a valid mobile number."),
    city: text("Enter your city.", 80),
    state: text("Enter your state.", 80),
    institution: text("Enter your college or university.", 160),
    degree: z.enum(["BBA", "MBA", "Other"], { errorMap: () => ({ message: "Select your degree." }) }),
    degreeOther: z.string().trim().max(80).optional(),
    specialisation: text("Enter your specialisation.", 120),
    graduationYear: z.number({ required_error: "Enter your graduation year.", invalid_type_error: "Enter your graduation year." })
      .int("Enter a four-digit year.").min(1980, "Enter a year from 1980.").max(new Date().getFullYear() + 6, "Enter a realistic graduation year."),
    currentStatus: z.enum(statusOptions.map(o => o[0]) as [string, ...string[]], { errorMap: () => ({ message: "Select your current status." }) }),
    class10Percentage: percent,
    class12Percentage: percent,
    undergraduateCompleted: z.boolean(),
    mbaCompleted: z.boolean(),
    undergraduateCGPA: optionalNumber,
    undergraduateCGPAScale: optionalNumber,
    undergraduateConversionUniversity: z.string().trim().min(1).max(160).optional(),
    undergraduateEquivalentPercentage: z.number().finite().min(0).max(100).optional(),
    mbaCGPA: optionalNumber,
    mbaCGPAScale: optionalNumber,
  })
  .strict()
  .superRefine((s, ctx) => {
    const issue = (key: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [key], message });
    const age = ageOn(s.dateOfBirth);
    if (age === undefined) issue("dateOfBirth", "Enter a valid date of birth that is not in the future.");
    if (s.degree === "Other" && !s.degreeOther) issue("degreeOther", "Enter your degree.");
    if (s.degree !== "Other" && s.degreeOther) issue("degreeOther", "Remove the other degree, or select Other.");
    if (s.mbaCompleted && !s.undergraduateCompleted)
      issue(
        "mbaCompleted",
        "Confirm undergraduate completion before adding an MBA.",
      );
    if (s.undergraduateConversionUniversity && s.undergraduateEquivalentPercentage !== undefined)
      issue("undergraduateEquivalentPercentage", "Use either the configured university conversion or the official equivalent percentage.");
    if (!s.undergraduateCompleted && (s.undergraduateEquivalentPercentage !== undefined || s.undergraduateConversionUniversity))
      issue("undergraduateEquivalentPercentage", "An equivalent percentage requires a completed undergraduate degree.");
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
export * from "./enrollment";
export * from "./stage4";
export * from "./competency";
export * from "./proctoring";
export * from "./access";
export * from "./portal";
