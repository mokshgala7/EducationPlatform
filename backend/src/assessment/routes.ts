import { enrolledStage1 } from "../eligibility";
import { Router, type RequestHandler } from "express";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { rateLimit } from "express-rate-limit";
import { studentLimit } from "../limits";
import { createHash } from "node:crypto";
import { z } from "zod";
import { type CodeCheck, type ExamView, type Memory } from "@bfsi/validation";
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
import { autofillResponses, locked, publicItem, schedule, types, type Attempt } from "./domain";
import { isTester, randomFillEnabled } from "../testing";
import { retryGrant, useRetryGrant } from "../retries";
import { checkCode, otherDevice, otherDeviceMessage } from "../access/codes";
import mongoose from "mongoose";

const action = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("autofill"),
    revision: z.number().int().nonnegative(),
    mode: z.enum(["correct", "partial", "sample", "blank", "random"]).default("sample"),
  }).strict(),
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
      id: z.string().regex(/^q\d{2}$/),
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
export const questionAlias = (a: Attempt, id: string) => "q" + String(a.order.indexOf(id) + 1).padStart(2, "0");
export const questionFromAlias = (a: Attempt, alias: string) =>
  /^q\d{2}$/.test(alias) ? a.order[Number(alias.slice(1)) - 1] : undefined;

// Kept inside the API, never in the website's public folder, so diagrams cannot be fetched without an attempt.
const diagramDir = path.resolve(__dirname, "../../assets/assessment");
/**
 * Serves a Stage 2 diagram by attempt and question alias, so the image address never names the question set.
 * The random attempt ID is the capability: an <img> cannot send the student's key header.
 */
export const diagramRoute: RequestHandler = async (req, res) => {
  const { attemptId, alias, option } = req.params as Record<string, string | undefined>;
  if (!z.string().uuid().safeParse(attemptId).success) throw new ExamError(404, "Diagram unavailable.");
  const a = await attempts().findOne({ _id: attemptId! });
  const id = a && questionFromAlias(a, alias ?? "");
  // While the attempt runs, only the diagram of the question the student is on can be fetched.
  if (a && a.status === "in_progress" && id !== a.order[a.index]) throw new ExamError(404, "Diagram unavailable.");
  const q = a && id ? (await bankFor(a.bankVersion, a.setId)).find((x) => x.id === id) : undefined;
  if (!q?.visual) throw new ExamError(404, "Diagram unavailable.");
  if (option !== undefined && (!/^opt_[a-d]$/.test(option) || !/-(002|007)$/.test(q.visual))) throw new ExamError(404, "Diagram unavailable.");
  const file = q.visual + (option ? "-" + option.slice(4).toUpperCase() : "") + ".svg";
  const svg = await readFile(path.join(diagramDir, file)).catch(() => null);
  if (!svg) throw new ExamError(404, "Diagram unavailable.");
  res.set({
    "Content-Type": "image/svg+xml",
    "Cache-Control": "private, max-age=3600",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
    "Cross-Origin-Resource-Policy": "cross-origin",
  }).send(svg);
};

async function present(
  student: Identity,
  a: Attempt | null,
  prototypeDirect: boolean,
  tester = false,
): Promise<ExamView> {
  if (!a) return { student, prototypeDirect, stage: "instructions", serverNow: Date.now() };
  a = await finalise(a);
  const active = a.status === "in_progress";
  const qs = active ? await bankFor(a.bankVersion, a.setId) : [];
  const now = Date.now();
  const exposure = types.find((t) => (a.memory[t].end ?? 0) > now);
  // Students see per-attempt question aliases (q01–q50), never bank IDs, which would reveal the question set.
  const alias = (id: string) => questionAlias(a!, id);
  return {
    student,
    prototypeDirect,
    serverNow: now,
    stage: active ? "exam" : "result",
    attempt: {
      id: a._id,
      ...(tester ? { setId: a.setId } : {}),
      startedAt: a.startedAt,
      expiresAt: a.expiresAt,
      index: a.index,
      revision: a.revision,
      // Correct answers are sent only to authorised testers (server-controlled testing mode).
      showAnswers: tester,
      // Only the question the student is on is sent. The others are bare placeholders (number and status come from
      // the responses), so the whole paper can never be read or copied from one network response.
      // Authorised testers (testing mode, never on for students) still receive every question with its answer.
      questions: active
        ? a.order.map((id, position) => {
            if (position !== a!.index && !tester) return { id: alias(id), stem: "", kind: "", visual: null, memory: null, options: [] };
            const item = publicItem(qs.find((q) => q.id === id)!, a!, tester);
            return {
              ...item,
              id: alias(id),
              ...(item.visual
                ? { visual: alias(id), visualUrl: `/stage2/visual/${a!._id}/${alias(id)}`, visualOptions: /-(002|007)$/.test(item.visual) }
                : {}),
            };
          })
        : [],
      responses: active ? Object.fromEntries(Object.entries(a.responses).map(([id, r]) => [alias(id), r])) : {},
      locked: types.filter((t) => locked(a, t)).map((t) => schedule[t].recall),
      ...(active && exposure
        ? { exposure: { type: exposure, until: a.memory[exposure].end! } }
        : {}),
      ...(active
        ? {}
        : {
            submittedAt: a.submittedAt,
          }),
    },
  };
}
export function examRoutes(directStageAccess = false) {
  const router = Router();
  router.use(
    ...studentLimit("stage2", 300, 15_000),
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
      // One attempt per device: a running attempt can only be opened from the browser that started it.
      const running = await attempts().findOne(
        { studentId: res.locals.studentId, cohort: cohortId(), status: "in_progress", expiresAt: { $gt: Date.now() } },
        { projection: { deviceHash: 1 } },
      );
      if (otherDevice(running?.deviceHash, req.get("Device-Token"))) throw new ExamError(409, otherDeviceMessage);
      res.locals.tester = await isTester(req);
      res.locals.prototypeDirect = directStageAccess && student.prototypeSession === true;
      res.locals.student = {
        fullName: student.fullName,
        rollNumber: student.rollNumber,
        college: student.college,
      };
      next();
    },
  );
  router.get("/session", async (_req, res) => {
    const a = await attempts().findOne({
      studentId: res.locals.studentId,
      cohort: cohortId(),
    });
    res.json(await present(res.locals.student, a, res.locals.prototypeDirect, res.locals.tester));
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
  // Checks an access code before the student confirms the start. Nothing is consumed here.
  // Limited per student, not per network: a whole class often shares one campus IP address.
  router.post("/code", rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false,
    keyGenerator: req => "code:" + (req.get("Idempotency-Key") ?? "anonymous") }), async (req, res) => {
    const code = await checkCode(2, String(req.body?.code ?? ""));
    res.json({ stage: 2, expiresAt: code.expiresAt } satisfies CodeCheck);
  });
  router.post("/start", async (req, res) => {
    const parsed = z
      .object({ code: z.string().max(20).optional(), setId: z.enum(["A", "B", "C"]).optional() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) throw new ExamError(422, "Enter your assessment code.");
    const resumed = await attempts().findOne({ studentId: res.locals.studentId, cohort: cohortId() });
    const tester = res.locals.tester as boolean;
    // An administrator-approved retry restarts with a different set, under the same attempt ID, without a code.
    const grant = resumed ? null : await retryGrant(res.locals.studentId, 2);
    const retry = grant?.setId ? { setId: grant.setId, attemptId: grant.attemptId } : undefined;
    if (!resumed && !retry && parsed.data.setId && !tester) throw new ExamError(403, "Enter your assessment code.");
    const code = resumed || retry || !parsed.data.code ? undefined : await checkCode(2, parsed.data.code);
    if (!resumed && !retry && !code && !tester) throw new ExamError(422, "Enter your assessment code.");
    const a = resumed ?? await startAttempt(res.locals.studentId, parsed.data.setId, {
      code, tester, deviceToken: req.get("Device-Token"), retry,
    });
    if (grant) await useRetryGrant(grant.id);
    res.json(await present(res.locals.student, a, res.locals.prototypeDirect, res.locals.tester));
  });
  router.post("/:id/submit", async (req, res) => {
    const attempt = await attempts().findOne({
      _id: req.params.id,
      studentId: res.locals.studentId,
      cohort: cohortId(),
    });
    if (!attempt) throw new ExamError(404, "Attempt unavailable.");
    res.json(await present(res.locals.student, await finalise(attempt, true), res.locals.prototypeDirect, res.locals.tester));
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
      res.json(await present(res.locals.student, a, res.locals.prototypeDirect, res.locals.tester));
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
      if (!res.locals.tester && !(change.mode === "random" && randomFillEnabled()))
        throw new ExamError(403, "Autofill is available only in authorised testing mode.");
      a.responses = autofillResponses(a, await bankFor(a.bankVersion, a.setId), change.mode);
    } else if (change.action === "save") {
      change.id = questionFromAlias(a, change.id) ?? "";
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
        a.memory[exposing].end = now + 3000;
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
    res.json(await present(res.locals.student, a, res.locals.prototypeDirect, res.locals.tester));
  });
  return router;
}
