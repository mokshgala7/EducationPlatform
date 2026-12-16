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
/** The live website always uses the AWS API (it holds the private question banks and scoring configuration). */
const productionApi: Record<string, string> = {
  "education-platform-iota-inky.vercel.app": "https://16-4-167-189.sslip.io/api/v1",
};
export function apiUrl(path: string) {
  const base = productionApi[window.location.hostname] ?? import.meta.env.VITE_API_BASE_URL;
  if (!base)
    throw new SubmissionError(
      "The screening API address needs to be configured.",
    );
  return base.replace(/\/$/, "") + path;
}
export const accessKey = "screening-stage2-key";
const deviceKey = "bfsi-device-token";
export const testerStorageKey = "bfsi-tester-key";
/** A random per-browser token. Best effort only: clearing storage or using another browser creates a new one. */
export function deviceToken() {
  let token = localStorage.getItem(deviceKey);
  if (!token) {
    token = crypto.randomUUID();
    localStorage.setItem(deviceKey, token);
  }
  return token;
}
/** Tester key for this tab, set from the administrator dashboard. Only honoured by the server in testing mode. */
export const testerKey = () => sessionStorage.getItem(testerStorageKey) || "";
export function studentHeaders(token: string, json = false): Record<string, string> {
  const tester = testerKey();
  return {
    "Idempotency-Key": token,
    "Device-Token": deviceToken(),
    ...(tester ? { "Tester-Key": tester } : {}),
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}
const prototypeAccessKey = "screening-prototype-key";
let prototypeSession: Promise<string | null> | undefined;

export async function assessmentKey() {
  const enrollment = sessionStorage.getItem(accessKey);
  if (enrollment) return enrollment;
  prototypeSession ??= (async () => {
    const token = localStorage.getItem(prototypeAccessKey) || crypto.randomUUID();
    localStorage.setItem(prototypeAccessKey, token);
    const response = await fetch(apiUrl("/prototype/session"), {
      method: "POST",
      headers: { "Idempotency-Key": token },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error("The assessment service is unavailable.");
    const { enabled } = await response.json();
    return enabled === true ? token : null;
  })().catch(error => {
    prototypeSession = undefined;
    throw error;
  });
  return await prototypeSession || localStorage.getItem(accessKey);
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
/** Checks a Stage 2 or Stage 3 access code before the attempt starts. Nothing is consumed. */
export async function checkAccessCode(stage: 2 | 3, code: string) {
  const token = await assessmentKey();
  if (!token) throw new Error("Complete registration first.");
  const response = await fetch(apiUrl(stage === 2 ? "/stage2/exam/code" : "/stage3/code"), {
    method: "POST",
    headers: studentHeaders(token, true),
    body: JSON.stringify({ code }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || "Could not check the code. Try again.");
  return data as import("@bfsi/validation").CodeCheck;
}

/** A student's retry requests (interrupted stages), and a new request. */
export async function retryRequests(): Promise<import("@bfsi/validation").StudentRetryView[]> {
  const token = await assessmentKey();
  if (!token) return [];
  const response = await fetch(apiUrl("/retry"), { headers: studentHeaders(token), signal: AbortSignal.timeout(15_000) });
  if (!response.ok) return [];
  return response.json();
}
export async function requestRetry(body: { stage: 2 | 3 | 4; reason: string; approximateTime: string; details: string }) {
  const token = await assessmentKey();
  if (!token) throw new Error("Complete registration first.");
  const response = await fetch(apiUrl("/retry"), {
    method: "POST", headers: studentHeaders(token, true), body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || "Could not send the request. Try again.");
  return data as import("@bfsi/validation").StudentRetryView;
}
