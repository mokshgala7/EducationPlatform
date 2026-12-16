import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { requireDeveloperKey } from "../developerReview";
import { ExamError } from "../assessment/store";
import { dashboard, refreshFinalReport } from "../scoring/report";
import { evaluationQueue, evaluationView, recordEvaluation } from "../stage3/evaluation";
import { adminProctoring, deleteProctoring } from "../proctoring/store";
import { generateCode, listCodes, revokeCode } from "../access/codes";
import { keyFingerprint } from "../stage3/evaluation";
import { pilotExport, studentRecord } from "./students";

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
      await recordEvaluation({ ...req.body, attemptId: attemptId.data, method: "admin-interface-levels" }, req.get("Stage4-Review-Key") ?? "");
    } catch (error) {
      if (error instanceof z.ZodError) throw new ExamError(422, error.issues.some(i => i.path[0] === "evaluator")
        ? "Enter the evaluator's name."
        : "Select an approach and five criterion levels for every answered case.");
      throw error;
    }
    res.json(await evaluationView(attemptId.data));
  });
  // ---- Stage 2 and Stage 3 access codes
  router.post("/codes", async (_req, res) => {
    res.json(await listCodes());
  });
  router.post("/codes/generate", async (req, res) => {
    const body = z.object({ stage: z.union([z.literal(2), z.literal(3)]), setId: z.enum(["A", "B", "C"]) }).strict().safeParse(req.body);
    if (!body.success) throw new ExamError(422, "Choose Stage 2 or Stage 3 and Set A, B or C.");
    await generateCode(body.data.stage, body.data.setId, keyFingerprint(req.get("Stage4-Review-Key") ?? ""));
    res.json(await listCodes());
  });
  router.post("/codes/:code/revoke", async (req, res) => {
    const code = z.string().min(4).max(20).regex(/^[A-Za-z0-9-]+$/).safeParse(req.params.code);
    if (!code.success) throw new ExamError(422, "Invalid code.");
    await revokeCode(code.data, keyFingerprint(req.get("Stage4-Review-Key") ?? ""));
    res.json(await listCodes());
  });
  // ---- Student records and pilot export
  router.post("/students/:studentId", async (req, res) => {
    const studentId = id.safeParse(req.params.studentId);
    if (!studentId.success) throw new ExamError(422, "Invalid student.");
    res.json(await studentRecord(studentId.data));
  });
  router.post("/export", async (_req, res) => {
    res.json(await pilotExport());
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
