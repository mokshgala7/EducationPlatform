import { actorForToken, can } from "./admin/auth";
/**
 * Central switch for the temporary prototype-testing aids: visible correct answers, expected Stage 3 answers and the
 * autofill functions. They are available only when TESTING_MODE=true on the server AND the request's Tester-Key is a
 * configured tester key (TESTER_KEYS), the service key (STAGE4_REVIEW_KEYS) or the session token of a signed-in
 * administrator whose role allows testing. Ordinary students never receive them.
 * To remove the aids later, leave TESTING_MODE unset: no assessment code needs to change.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import type { Request } from "express";

const digest = (value: string) => createHash("sha256").update(value).digest();
const keys = (value?: string) => (value ?? "").split(",").map(key => key.trim()).filter(Boolean);

/**
 * TEMPORARY testing aid: a "Fill random answers" button for every student in Stages 2-4. It reveals no answer keys
 * (answers are picked at random). On by default for now; set RANDOM_FILL=off on the server, or change this line, to
 * remove it.
 */
export function randomFillEnabled() {
  return process.env.RANDOM_FILL !== "off";
}
export const pick = <T,>(items: readonly T[]) => items[Math.floor(Math.random() * items.length)];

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
export async function isTester(req: Request) {
  const supplied = req.get("Tester-Key");
  if (isTesterKey(supplied)) return true;
  if (!testingEnabled() || !supplied) return false;
  const actor = await actorForToken(supplied).catch(() => null);
  return Boolean(actor && !actor.mustChangePassword && can(actor, "testing"));
}
