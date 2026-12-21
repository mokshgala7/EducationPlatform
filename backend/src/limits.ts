/**
 * Request limits for student routes.
 *
 * A whole class in a college computer lab usually reaches the server from one public network address, so a limit
 * counted per address blocks honest students. Each route therefore has two limits:
 *  - per student (the browser's registration key, or the attempt for images): the normal protection;
 *  - per network address: a much higher ceiling that still stops one address from flooding the server, for
 *    example with many made-up keys.
 * Requests without a valid key are counted per network address at the per-student limit.
 */
import type { Request, RequestHandler } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const network = (req: Request) => ipKeyGenerator(req.ip ?? "unknown");
const base = { windowMs: 60_000, standardHeaders: "draft-7", legacyHeaders: false } as const;

export function studentLimit(
  name: string,
  perStudent: number,
  perNetwork: number,
  options: { message?: object; student?: (req: Request) => string | undefined } = {},
): RequestHandler[] {
  const student = options.student ?? (req => req.get("Idempotency-Key"));
  const message = options.message ? { message: options.message } : {};
  return [
    rateLimit({ ...base, ...message, limit: perNetwork, keyGenerator: req => name + ":net:" + network(req) }),
    rateLimit({
      ...base,
      ...message,
      limit: perStudent,
      keyGenerator: req => {
        const id = student(req) ?? "";
        return uuid.test(id) ? name + ":" + id.toLowerCase() : name + ":anon:" + network(req);
      },
    }),
  ];
}
