/**
 * Which stage a student may open now, so the site can keep students on their own stage: no skipping ahead and
 * no going back to the home page or an earlier stage once the assessment has started. The stage routes enforce
 * the same order on the server; this endpoint only tells the site where to send the student.
 */
import { createHash } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { Student } from "./student";
import { enrolledStage1 } from "./eligibility";
import { currentAttempt, retryGrant } from "./retries";

export type StudentStage = 1 | 2 | 3 | 4 | "done" | "any";

export async function currentStage(studentId: string): Promise<Exclude<StudentStage, 1 | "any">> {
  // An approved retry sends the student back to that stage until it is used.
  for (const stage of [2, 3, 4] as const) if (await retryGrant(studentId, stage)) return stage;
  const stage2 = await currentAttempt(studentId, 2) as { status?: string } | null;
  if (stage2?.status !== "submitted") return 2;
  const stage3 = await currentAttempt(studentId, 3) as { submittedAt?: number } | null;
  if (!stage3?.submittedAt) return 3;
  const stage4 = await currentAttempt(studentId, 4) as { submittedAt?: number } | null;
  if (!stage4?.submittedAt) return 4;
  return "done";
}

export function progressRoutes(directStageAccess = false) {
  const router = Router();
  router.get("/", rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    // Prototype mode (PROTOTYPE_DIRECT_STAGE_ACCESS=true) lets testers open any stage.
    if (directStageAccess) return void res.json({ stage: "any" satisfies StudentStage });
    const token = req.get("Idempotency-Key") ?? "";
    if (!z.string().uuid().safeParse(token).success) return void res.json({ stage: 1 satisfies StudentStage });
    const student = await Student.findOne({
      ownerHash: createHash("sha256").update(token).digest("hex"), ...enrolledStage1,
    }, "_id").lean();
    res.json({ stage: student ? await currentStage(String(student._id)) : 1 });
  });
  return router;
}
