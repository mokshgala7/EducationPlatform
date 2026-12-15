import type { ProctoringPolicy } from "@bfsi/validation";

const int = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  const value = raw === undefined || raw.trim() === "" ? fallback : Number(raw);
  if (!Number.isInteger(value) || value < min || value > max)
    throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return value;
};

/**
 * Proctoring settings, read on every call so tests and operators can change them through the environment.
 * The camera feed never leaves the student's browser: there is deliberately no setting that records or uploads it.
 */
export function proctoringSettings(): ProctoringPolicy {
  return {
    enabled: process.env.PROCTORING_ENABLED !== "false",
    logRetentionDays: int("PROCTORING_LOG_RETENTION_DAYS", 180, 1, 3650),
  };
}
