import express, { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { createHash } from "node:crypto";
import { z } from "zod";
import { attemptRef, proctoredStage, proctoringEventBatch } from "@bfsi/validation";
import { ExamError } from "../assessment/store";
import { enrolledStage1 } from "../eligibility";
import { Student } from "../student";
import { proctoringStatus, recordConsent, recordEvents } from "./store";

/** Student-facing proctoring API: consent and activity events only. No camera data is accepted. */
export function proctoringRoutes(directStageAccess = false) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 60_000,
      limit: 240,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      keyGenerator: req => req.get("Idempotency-Key") || "anonymous",
    }),
    express.json({ limit: "48kb" }),
    async (req, res, next) => {
      res.set("Cache-Control", "no-store");
      const token = req.get("Idempotency-Key") ?? "";
      if (!z.string().uuid().safeParse(token).success) throw new ExamError(403, "Complete Stage 1 first.");
      const student = await Student.findOne({
        ownerHash: createHash("sha256").update(token).digest("hex"),
        ...(directStageAccess ? { $or: [enrolledStage1, { prototypeSession: true }] } : enrolledStage1),
      }, "_id").lean();
      if (!student) throw new ExamError(403, "Complete Stage 1 first.");
      res.locals.studentId = String(student._id);
      next();
    },
  );
  const stageQuery = z.object({ stage: z.coerce.number().pipe(proctoredStage), attemptId: attemptRef.optional() }).strict();
  router.get("/status", async (req, res) => {
    const q = stageQuery.safeParse(req.query);
    if (!q.success) throw new ExamError(422, "Invalid proctoring request.");
    res.json(await proctoringStatus(res.locals.studentId, q.data.stage, q.data.attemptId));
  });
  router.post("/consent", async (req, res) => {
    const body = z.object({ stage: proctoredStage, noticeVersion: z.string().max(80), consent: z.literal(true) }).strict().safeParse(req.body);
    if (!body.success) throw new ExamError(422, "Agreement to the camera notice is required.");
    await recordConsent(res.locals.studentId, body.data.stage, body.data.noticeVersion);
    res.json(await proctoringStatus(res.locals.studentId, body.data.stage));
  });
  router.post("/events", async (req, res) => {
    const body = proctoringEventBatch.safeParse(req.body);
    if (!body.success) throw new ExamError(422, "Invalid activity log.");
    res.json({ counts: await recordEvents(res.locals.studentId, body.data.sentAt, body.data.events), serverNow: Date.now() });
  });
  return router;
}
