import { developerReviewLimit, requireDeveloperKey } from "../developerReview";
import { enrolledStage1 } from "../eligibility";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { createHash } from "node:crypto";
import { z } from "zod";
import { blankResponse, type ExamView, type Memory } from "@bfsi/validation";
import { Student } from "../student";
import {
  attempts,
  bankFor,
  cohortId,
  ExamError,
  finalise,
  startAttempt,
  stimuli,
} from "./store";
import { locked, publicItem, schedule, types, type Attempt } from "./domain";
import mongoose from "mongoose";

const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("autofill"), revision: z.number().int().nonnegative() }).strict(),
  z
    .object({
      action: z.literal("visit"),
      index: z.number().int().min(0).max(49),
      revision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal("save"),
      id: z.string().regex(/^[ABC]-\d{3}$/),
      revision: z.number().int().nonnegative(),
      response: z
        .object({
          answer: z.string().max(300),
          marked: z.boolean(),
          eliminated: z.array(z.string().max(12)).max(6),
        })
        .strict(),
    })
    .strict(),
]);
type Identity = { fullName: string; rollNumber: string; college: string };
async function present(
  student: Identity,
  a: Attempt | null,
  prototypeDirect: boolean,
  developerReview = false,
): Promise<ExamView> {
  if (!a) return { student, prototypeDirect, stage: "instructions", serverNow: Date.now() };
  a = await finalise(a);
  const active = a.status === "in_progress";
  const qs = active ? await bankFor(a.bankVersion, a.setId) : [];
  const now = Date.now();
  const exposure = types.find((t) => (a.memory[t].end ?? 0) > now);
  return {
    student,
    prototypeDirect,
    serverNow: now,
    stage: active ? "exam" : "result",
    attempt: {
      id: a._id,
      setId: a.setId,
      startedAt: a.startedAt,
      expiresAt: a.expiresAt,
      index: a.index,
      revision: a.revision,
      showAnswers: a.showAnswers,
      questions: active
        ? a.order.map((id) =>
            publicItem(qs.find((q) => q.id === id)!, a, a.showAnswers),
          )
        : [],
      responses: active ? a.responses : {},
      locked: types.filter((t) => locked(a, t)).map((t) => schedule[t].recall),
      ...(active && exposure
        ? { exposure: { type: exposure, until: a.memory[exposure].end! } }
        : {}),
      ...(active
        ? {}
        : {
            submittedAt: a.submittedAt,
            ...(developerReview && a.result ? {
              result: { total: a.result.total, categories: a.result.categories,
                answered: a.result.answered, correct: a.result.correct },
              qualification: a.qualification,
            } : {}),
          }),
    },
  };
}
export function examRoutes(directStageAccess = false) {
  const router = Router();
  router.use(
    rateLimit({
      windowMs: 60000,
      limit: 300,
      standardHeaders: "draft-7",
      legacyHeaders: false,
    }),
    async (req, res, next) => {
      res.set("Cache-Control", "no-store");
      const token = req.get("Idempotency-Key") ?? "";
      if (!z.string().uuid().safeParse(token).success)
        throw new ExamError(403, "Complete Stage 1 to enter this assessment.");
      const student = await Student.findOne(
        {
          ownerHash: createHash("sha256").update(token).digest("hex"),
          ...(directStageAccess ? { $or: [enrolledStage1, { prototypeSession: true }] } : enrolledStage1),
        },
        "fullName rollNumber college prototypeSession",
      ).lean();
      if (!student)
        throw new ExamError(
          403,
          "Complete Stage 1 to enter this assessment.",
        );
      res.locals.studentId = String(student._id);
      res.locals.prototypeDirect = directStageAccess && student.prototypeSession === true;
      res.locals.student = {
        fullName: student.fullName,
        rollNumber: student.rollNumber,
        college: student.college,
      };
      next();
    },
  );
  router.post("/review", developerReviewLimit, requireDeveloperKey, async (_req, res) => {
    const a = await attempts().findOne({ studentId: res.locals.studentId, cohort: cohortId() });
    const report = await present(res.locals.student, a, res.locals.prototypeDirect, true);
    if (!report.attempt?.result) throw new ExamError(403, "Review opens after Stage 2 submission.");
    res.json(report);
  });
  router.get("/session", async (_req, res) => {
    const a = await attempts().findOne({
      studentId: res.locals.studentId,
      cohort: cohortId(),
    });
    res.json(await present(res.locals.student, a, res.locals.prototypeDirect));
  });
  router.get("/:id/exposure", async (req, res) => {
    const a = await attempts().findOne({
      _id: req.params.id,
      studentId: res.locals.studentId,
      cohort: cohortId(),
      status: "in_progress",
    });
    const serverNow = Date.now();
    const type =
      a &&
      a.expiresAt > serverNow &&
      types.find((t) => (a.memory[t].end || 0) > serverNow);
    if (!a || !type) {
      res.status(410).json({ serverNow });
      return;
    }
    res.json({
      serverNow,
      type,
      value: a.memory[type].value,
      until: a.memory[type].end,
    });
  });
  router.post("/start", async (req, res) => {
    const parsed = z
      .object({ setId: z.enum(["A", "B", "C"]) })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) throw new ExamError(422, "Choose Set A, B or C.");
    const a = await startAttempt(res.locals.studentId, parsed.data.setId);
    res.json(await present(res.locals.student, a, res.locals.prototypeDirect));
  });
  router.post("/:id/submit", async (req, res) => {
    const attempt = await attempts().findOne({
      _id: req.params.id,
      studentId: res.locals.studentId,
      cohort: cohortId(),
    });
    if (!attempt) throw new ExamError(404, "Attempt unavailable.");
    res.json(await present(res.locals.student, await finalise(attempt, true), res.locals.prototypeDirect));
  });
  router.patch("/:id", async (req, res) => {
    const parsed = action.safeParse(req.body);
    if (!parsed.success) throw new ExamError(422, "Invalid assessment change.");
    const change = parsed.data;
    const a = await attempts().findOne({
      _id: req.params.id,
      studentId: res.locals.studentId,
      cohort: cohortId(),
    });
    if (!a) throw new ExamError(404, "Attempt unavailable.");
    const now = Date.now();
    if (a.status === "submitted" || now >= a.expiresAt) {
      res.json(await present(res.locals.student, a, res.locals.prototypeDirect));
      return;
    }
    if (change.revision !== a.revision)
      throw new ExamError(
        409,
        "Your attempt changed in another window. Reload before editing.",
      );
    if (types.some((t) => (a.memory[t].end ?? 0) > now))
      throw new ExamError(409, "The memory display is still active.");
    let exposing: Memory | undefined;
    if (change.action === "autofill") {
      if (!directStageAccess) throw new ExamError(403, "Autofill requires prototype mode.");
      for (const [index, id] of a.order.entries()) {
        const response = a.responses[id] ?? blankResponse();
        if (response.answer.trim()) continue;
        const options = a.options[id].filter(option => !response.eliminated.includes(option));
        const answer = a.options[id].length ? options[index % options.length]
          : index === schedule.word.recall ? "sample" : "42";
        if (answer) a.responses[id] = { ...response, answer };
      }
    } else if (change.action === "save") {
      if (change.id !== a.order[a.index])
        throw new ExamError(409, "Question has changed. Reload to continue.");
      const t = types.find((t) => schedule[t].recall === a.index);
      if (t && locked(a, t))
        throw new ExamError(409, "This recall question is locked.");
      const r = change.response,
        ids = a.options[change.id];
      if (
        r.eliminated.some((v) => !ids.includes(v)) ||
        (ids.length &&
          r.answer &&
          (!ids.includes(r.answer) || r.eliminated.includes(r.answer)))
      )
        throw new ExamError(422, "Invalid answer option.");
      a.responses[change.id] = r;
    } else {
      let i = change.index;
      exposing = types.find(
        (t) => i >= schedule[t].expose && !a.memory[t].start,
      );
      if (exposing) {
        i = schedule[exposing].expose;
        a.memory[exposing].start = now;
        a.memory[exposing].end = now + 4000;
      }
      const recall = types.find((t) => i === schedule[t].recall);
      if (recall && locked(a, recall))
        throw new ExamError(
          409,
          "Visit 20 distinct intervening questions to unlock recall.",
        );
      a.index = i;
      for (const t of types)
        if (
          a.memory[t].start &&
          i >= schedule[t].expose &&
          i < schedule[t].recall &&
          !a.memory[t].visits.includes(i)
        )
          a.memory[t].visits.push(i);
    }
    await mongoose.connection.transaction(async (session) => {
      const update = await attempts().updateOne(
        {
          _id: a._id,
          revision: a.revision,
          status: "in_progress",
          expiresAt: { $gt: Date.now() },
        },
        {
          $set: { index: a.index, memory: a.memory, responses: a.responses },
          $inc: { revision: 1 },
        },
        { session },
      );
      if (!update.modifiedCount)
        throw new ExamError(
          409,
          "The attempt changed or expired. Reload to continue.",
        );
      if (exposing)
        await stimuli().updateOne(
          { _id: a.memory[exposing].stimulusId, attemptId: a._id },
          { $set: { status: "used", exposedAt: now } },
          { session },
        );
    });
    a.revision++;
    res.json(await present(res.locals.student, a, res.locals.prototypeDirect));
  });
  return router;
}
