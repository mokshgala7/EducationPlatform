import { developerReviewLimit, requireDeveloperKey } from "../developerReview";
import { enrolledStage1 } from "../eligibility";
import { Router } from "express";
import type { Stage4ReviewView } from "@bfsi/validation";
import { createHash, timingSafeEqual } from "node:crypto";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { Student } from "../student";
import { attempts, cohortId, ExamError } from "../assessment/store";
import { finishWritten, written } from "../stage3/store";
import { advanceStage4, stage4Attempts, stage4View, startStage4 } from "./store";
import { stage4Report } from "./scoring";
import { stage4BankAvailable, type BankQuestion } from "./bank";
import { isTester } from "../testing";

/**
 * Testing aid. "sample" gives valid mid-range Likert responses (personality items have no correct answers) and
 * rotates the scenario options; "high" and "low" choose the highest- or lowest-rated scenario and behaviour options.
 * Response-quality items receive consistent answers so the confidence checks can be exercised.
 */
function sampleOption(q: BankQuestion, index: number, mode: "sample" | "high" | "low", chosen: Record<string, string>) {
  const scored = q.options.filter(o => o.score !== null);
  if (q.pair && chosen[q.pair.id]) {
    const v = Number(chosen[q.pair.id]);
    const id = String(q.pair.opposite ? 6 - v : v);
    if (q.options.some(o => o.id === id)) return id;
  }
  if (q.expected !== undefined && q.options.some(o => o.id === String(q.expected))) return String(q.expected);
  if (q.trait) return mode === "sample" ? String(2 + (index % 3)) : mode === "high" ? (q.reverse ? "2" : "4") : (q.reverse ? "4" : "2");
  if (mode !== "sample" && scored.length) {
    const sorted = [...scored].sort((x, y) => x.score! - y.score!);
    return (mode === "high" ? sorted.at(-1)! : sorted[0]).id;
  }
  return q.options[index % q.options.length].id;
}

const digest = (value: string) => createHash("sha256").update(value).digest();
const matches = (value?: string, expected?: string) =>
  Boolean(value && expected && timingSafeEqual(digest(value), digest(expected)));
const revision = z.number().int().nonnegative();
const patch = z.object({
  revision, index: z.number().int().min(0).max(59), optionId: z.string().max(1).optional(),
  marked: z.boolean().optional(),
  activeMs: z.number().int().min(0).max(720_000).nullable(),
}).strict();

export function stage4Routes(directStageAccess = false) {
  const router = Router();
  router.use(
    rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false }),
    async (req, res, next) => {
      res.set("Cache-Control", "no-store");
      const token = req.get("Idempotency-Key") ?? "";
      const required = "Submit Stage 3 to open Stage 4.";
      if (!z.string().uuid().safeParse(token).success) throw new ExamError(403, required);
      const student = await Student.findOne({
        ownerHash: digest(token).toString("hex"),
        ...(directStageAccess ? {
          $or: [enrolledStage1, { prototypeSession: true }],
        } : enrolledStage1),
      }, "fullName rollNumber prototypeSession").lean();
      if (!student) throw new ExamError(403, required);
      let id = `prototype:${cohortId()}:${student._id}`;
      if (!directStageAccess) {
        const stage2 = await attempts().findOne({
          studentId: String(student._id), cohort: cohortId(), status: "submitted",
        });
        if (!stage2?.result) throw new ExamError(403, required);
        const stage3 = await written().findOne({ stage2AttemptId: stage2._id });
        if (!stage3 || !(await finishWritten(stage3)).submittedAt) throw new ExamError(403, required);
        id = stage3._id;
      }
      const record = await stage4Attempts().findOne({ _id: id });
      const internal = record?.internal ?? stage4BankAvailable();
      // The IPIP items are public domain; the optional access key still restricts who can open the private bank.
      if (internal && process.env.STAGE4_INTERNAL_ACCESS_KEY &&
          !matches(req.get("Stage4-Access-Key"), process.env.STAGE4_INTERNAL_ACCESS_KEY))
        throw new ExamError(401, "Enter the internal Stage 4 access key.");
      res.locals.id = id;
      res.locals.studentId = String(student._id);
      res.locals.record = record;
      res.locals.internal = internal;
      res.locals.candidate = { fullName: student.fullName, rollNumber: student.rollNumber };
      next();
    },
  );
  router.get("/session", async (_req, res) => {
    const { record, candidate, internal } = res.locals;
    res.json(stage4View(candidate, record ? await advanceStage4(record) : null, internal));
  });
  router.post("/start", async (req, res) => {
    if (req.body?.consent !== true) throw new ExamError(422, "Privacy consent is required.");
    const { id, candidate, internal } = res.locals;
    res.json(stage4View(candidate, await advanceStage4(await startStage4(id, internal, res.locals.studentId)), internal));
  });
  router.patch("/session", async (req, res) => {
    const { record, candidate, internal } = res.locals;
    if (!record) throw new ExamError(404, "Stage 4 attempt unavailable.");
    const a = await advanceStage4(record);
    const data = patch.safeParse(req.body);
    if (!data.success) throw new ExamError(422, "Invalid Stage 4 update.");
    const change = data.data;
    if (a.section !== record.section || a.submittedAt) {
      res.json(stage4View(candidate, a, internal));
      return;
    }
    const questions = a.bank[a.section];
    const q = questions[a.index];
    if (change.index >= questions.length ||
        (change.optionId !== undefined && !q.options.some(o => o.id === change.optionId)))
      throw new ExamError(422, "Invalid Stage 4 question or response.");
    const now = Date.now();
    const prior = a.dwell[q.id];
    const dwell = change.activeMs === null || prior === null ? null
      : (prior ?? 0) + Math.min(change.activeMs, Math.max(0, now - a.visitedAt));
    const response = change.optionId === undefined ? {} : {
      ["answers." + q.id]: { optionId: change.optionId, activeMs: a.answers[q.id] ? a.answers[q.id].activeMs : dwell },
    };
    const saved = await stage4Attempts().findOneAndUpdate(
      { _id: a._id, revision: change.revision, expiresAt: { $gt: now }, submittedAt: { $exists: false } },
      { $set: { ...response, ...(change.marked !== undefined && { ["marked." + q.id]: change.marked }), index: change.index, visitedAt: now, ["dwell." + q.id]: dwell }, $inc: { revision: 1 } },
      { returnDocument: "after" },
    );
    if (!saved) throw new ExamError(409, "Stage 4 changed. Reload the assessment to continue.");
    res.json(stage4View(candidate, await advanceStage4(saved), internal));
  });
  router.post("/autofill", async (req, res) => {
    if (!isTester(req)) throw new ExamError(403, "Autofill is available only in authorised testing mode.");
    const mode = z.enum(["sample", "high", "low"]).default("sample").safeParse(req.body?.mode);
    if (!mode.success) throw new ExamError(422, "Invalid autofill mode.");
    const { record, candidate, internal } = res.locals;
    if (!record) throw new ExamError(404, "Stage 4 attempt unavailable.");
    const a = await advanceStage4(record);
    if (a.submittedAt || a.section !== record.section) {
      res.json(stage4View(candidate, a, internal));
      return;
    }
    if (req.body?.revision !== a.revision) throw new ExamError(409, "Stage 4 changed. Reload the assessment to continue.");
    const answers = { ...a.answers };
    const chosen = Object.fromEntries(Object.entries(answers).map(([id, v]) => [id, v.optionId]));
    for (const [index, question] of a.bank.slice(a.section).flat().entries()) {
      if (mode.data === "sample" && answers[question.id]) continue; // keep the tester's own answers
      const optionId = sampleOption(question, index, mode.data, chosen);
      answers[question.id] = { optionId, activeMs: null };
      chosen[question.id] = optionId;
    }
    const saved = await stage4Attempts().findOneAndUpdate(
      { _id: a._id, revision: a.revision, submittedAt: { $exists: false }, expiresAt: { $gt: Date.now() } },
      { $set: { answers }, $inc: { revision: 1 } }, { returnDocument: "after" },
    );
    if (!saved) throw new ExamError(409, "Stage 4 changed. Reload the assessment to continue.");
    res.json(stage4View(candidate, saved, internal));
  });
  router.post("/submit", async (req, res) => {
    const { record, candidate, internal } = res.locals;
    if (!record) throw new ExamError(404, "Stage 4 attempt unavailable.");
    const requested = revision.safeParse(req.body?.revision);
    if (!requested.success) throw new ExamError(422, "Invalid Stage 4 section submission.");
    const a = await advanceStage4(record, requested.data);
    if (!a.submittedAt && a.section === record.section)
      throw new ExamError(409, "Stage 4 changed. Reload the assessment to continue.");
    res.json(stage4View(candidate, a, internal));
  });
  router.post("/review", developerReviewLimit, requireDeveloperKey, async (_req, res) => {
    const { record } = res.locals;
    if (!record) throw new ExamError(403, "Review opens after Stage 4 submission.");
    const a = await advanceStage4(record);
    if (!a.submittedAt) throw new ExamError(403, "Review opens after Stage 4 submission.");
    res.json({
      report: stage4Report(a.bank, a.answers, a.timing, a.bankVersion ?? "superseded-hexaco-60"),
    } satisfies Stage4ReviewView);
  });
  return router;
}
