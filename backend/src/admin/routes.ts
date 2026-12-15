import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { requireDeveloperKey } from "../developerReview";
import { ExamError } from "../assessment/store";
import { dashboard, refreshFinalReport } from "../scoring/report";
import { evaluationQueue, evaluationView, recordEvaluation } from "../stage3/evaluation";
import { adminProctoring, deleteProctoring } from "../proctoring/store";

/** Administrator API: dashboard, final reports and Stage 3 manual evaluation. Protected by the review key. */
export function adminRoutes() {
  const router = Router();
  router.use(
    rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false }),
    (_req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    requireDeveloperKey,
  );
  const id = z.string().min(1).max(64).regex(/^[\w:-]+$/);
  router.post("/dashboard", async (_req, res) => {
    res.json(await dashboard());
  });
  router.post("/reports/:studentId", async (req, res) => {
    const studentId = id.safeParse(req.params.studentId);
    if (!studentId.success) throw new ExamError(422, "Invalid student.");
    const state = await refreshFinalReport(studentId.data);
    if (!state.report) throw new ExamError(409, state.status === "AWAITING_STAGE3_EVALUATION"
      ? "The final report is generated after Stage 3 is evaluated."
      : "The final report is generated after all four stages are complete.");
    res.json(state.report);
  });
  router.post("/stage3/queue", async (_req, res) => {
    res.json(await evaluationQueue());
  });
  router.post("/stage3/:attemptId", async (req, res) => {
    const attemptId = z.string().uuid().safeParse(req.params.attemptId);
    if (!attemptId.success) throw new ExamError(422, "Invalid attempt.");
    res.json(await evaluationView(attemptId.data));
  });
  router.post("/stage3/:attemptId/evaluate", async (req, res) => {
    const attemptId = z.string().uuid().safeParse(req.params.attemptId);
    if (!attemptId.success) throw new ExamError(422, "Invalid attempt.");
    try {
      await recordEvaluation({ ...req.body, attemptId: attemptId.data, method: "admin-interface-levels" });
    } catch (error) {
      if (error instanceof z.ZodError) throw new ExamError(422, "Select an approach and five criterion levels for every answered case.");
      throw error;
    }
    res.json(await evaluationView(attemptId.data));
  });
  router.post("/proctoring/:studentId", async (req, res) => {
    const studentId = id.safeParse(req.params.studentId);
    if (!studentId.success) throw new ExamError(422, "Invalid student.");
    res.json(await adminProctoring(studentId.data));
  });
  router.post("/proctoring/:studentId/delete", async (req, res) => {
    const studentId = id.safeParse(req.params.studentId);
    const body = z.object({ confirm: z.literal("DELETE") }).strict().safeParse(req.body);
    if (!studentId.success || !body.success) throw new ExamError(422, "Type DELETE to confirm.");
    const removed = await deleteProctoring(studentId.data, req.get("Stage4-Review-Key") ?? "");
    res.json({ ...removed, proctoring: await adminProctoring(studentId.data) });
  });
  return router;
}
