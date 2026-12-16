/**
 * Central switch for the temporary prototype-testing aids: visible correct answers, expected Stage 3 answers and the
 * autofill functions. They are available only when TESTING_MODE=true on the server AND the request carries a valid
 * tester key (TESTER_KEYS) or administrator key (STAGE4_REVIEW_KEYS). Ordinary students never receive them.
 * To remove the aids later, leave TESTING_MODE unset: no assessment code needs to change.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { Request } from "express";

const digest = (value: string) => createHash("sha256").update(value).digest();
const keys = (value?: string) => (value ?? "").split(",").map(key => key.trim()).filter(Boolean);

export function testingEnabled() {
  return process.env.TESTING_MODE === "true";
}
function testerKeys() {
  return [...keys(process.env.TESTER_KEYS), ...keys(process.env.STAGE4_REVIEW_KEYS || process.env.STAGE4_REVIEW_KEY)];
}
/** True when testing mode is on and the supplied key matches a configured tester or administrator key. */
export function isTesterKey(supplied?: string) {
  if (!testingEnabled() || !supplied) return false;
  const value = digest(supplied);
  return testerKeys().some(key => timingSafeEqual(digest(key), value));
}
export function isTester(req: Request) {
  return isTesterKey(req.get("Tester-Key"));
}
