import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { ExamError } from "./assessment/store";

const hash = (key: string) => createHash("sha256").update(key).digest();

export const developerReviewLimit = rateLimit({
  windowMs: 60_000,
  limit: 25,
  standardHeaders: "draft-7",
  legacyHeaders: false,
});
export const requireDeveloperKey: RequestHandler = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const configured = (process.env.STAGE4_REVIEW_KEYS || process.env.STAGE4_REVIEW_KEY || "")
    .split(",").map(key => key.trim()).filter(Boolean);
  const supplied = hash(req.get("Stage4-Review-Key") ?? "");
  if (!configured.some(key => timingSafeEqual(hash(key), supplied)))
    throw new ExamError(403, "A valid developer review key is required.");
  next();
};
