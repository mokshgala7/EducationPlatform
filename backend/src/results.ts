/** Student-facing results: the 20 parameter scores only. Everything else in the final report stays administrator-only. */
import { createHash } from "node:crypto";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { StudentResults } from "@bfsi/validation";
import { Student } from "./student";
import { enrolledStage1 } from "./eligibility";
import { ExamError } from "./assessment/store";
import { refreshFinalReport } from "./scoring/report";
import { scoringConfig } from "./scoring/config";
import { written } from "./stage3/store";
import { aiState } from "./stage3/ai";

export function resultRoutes(directStageAccess = false) {
  const router = Router();
  router.get("/", rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: "draft-7", legacyHeaders: false,
    keyGenerator: req => "results:" + (req.get("Idempotency-Key") ?? "anonymous") }), async (req, res) => {
    res.set("Cache-Control", "no-store");
    const token = req.get("Idempotency-Key") ?? "";
    if (!z.string().uuid().safeParse(token).success) throw new ExamError(403, "Complete registration to view results.");
    const student = await Student.findOne({
      ownerHash: createHash("sha256").update(token).digest("hex"),
      ...(directStageAccess ? { $or: [enrolledStage1, { prototypeSession: true }] } : enrolledStage1),
    }, "_id").lean();
    if (!student) throw new ExamError(403, "Complete registration to view results.");
    if (!scoringConfig()) {
      res.json({ status: "unavailable", stages: { stage2: false, stage3: false, stage4: false } } satisfies StudentResults);
      return;
    }
    const state = await refreshFinalReport(String(student._id));
    const stages = { stage2: state.stages.stage2, stage3: state.stages.stage3 !== "missing", stage4: state.stages.stage4 };
    if (!state.report) {
      if (state.status === "AWAITING_STAGE3_EVALUATION") {
        const attempt = await written().findOne({ studentId: String(student._id), submittedAt: { $exists: true } }, { sort: { submittedAt: -1 } });
        const ai = attempt ? aiState(attempt).status : "off";
        res.json({ status: "awaiting_evaluation", stages, marking: ai === "failed" || ai === "off" ? "delayed" : "in_progress" } satisfies StudentResults);
        return;
      }
      res.json({ status: "in_progress", stages } satisfies StudentResults);
      return;
    }
    const report = state.report;
    // Explicit allow-list: nothing else from the report is copied into the student response.
    const parameters = [...report.parameters, report.overallPersonality]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(p => ({ id: p.id, name: p.name, score: p.score?.display ?? null }));
    res.json({ status: "ready", stages, generatedAt: report.generatedAt, parameters } satisfies StudentResults);
  });
  return router;
}
