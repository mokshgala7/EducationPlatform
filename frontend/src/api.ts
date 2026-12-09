import type { Submission } from "@bfsi/validation";
export type Result = {
  success: true;
  studentId: string;
  stage1Status: "completed";
  screeningMode: "prototype" | "academic";
  academicEligibility: "eligible" | "ineligible" | "not_evaluated";
  canProceedToStage2: boolean;
  eligibilityReasons: string[];
};
export type Errors = Record<string, string>;
export class SubmissionError extends Error {
  constructor(
    message: string,
    public fields: Errors = {},
  ) {
    super(message);
  }
}
function apiUrl(path: string) {
  const base = import.meta.env.VITE_API_BASE_URL;
  if (!base)
    throw new SubmissionError(
      "The screening API address needs to be configured.",
    );
  return base.replace(/\/$/, "") + path;
}
export const accessKey = "screening-stage2-key";
export async function loadRequirements(): Promise<string[]> {
  const res = await fetch(apiUrl("/stage1/requirements"), {signal: AbortSignal.timeout(90000)});
  if (!res.ok) throw new Error("Requirements unavailable");
  return (await res.json()).requirements;
}
export async function verifyAccess(key: string): Promise<boolean> {
  const res = await fetch(apiUrl("/stage2/access"), {method: "POST", headers: {"Idempotency-Key":key}, signal: AbortSignal.timeout(90000)});
  if (res.status === 403) return false;
  if (!res.ok) throw new Error("Access check unavailable");
  return (await res.json()).allowed === true;
}
export async function submit(body: Submission, key: string): Promise<Result> {
  const response = await fetch(apiUrl("/stage1/submit"), {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });
  const data = await response.json();
  if (!response.ok || !data.success)
    throw new SubmissionError(
      data.message || "Submission failed. Please retry.",
      Object.fromEntries(
        Object.entries(data.errors || {}).map(([k, v]) => [
          k,
          (v as string[])[0],
        ]),
      ),
    );
  if (
    data.stage1Status !== "completed" ||
    !data.studentId ||
    !Array.isArray(data.eligibilityReasons) ||
    typeof data.canProceedToStage2 !== "boolean"
  )
    throw new Error("Invalid response");
  return data;
}
