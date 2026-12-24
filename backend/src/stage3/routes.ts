import { sanitizeAnswerHtml } from "@bfsi/validation";
import { kickAiMarking } from "./ai";
import { pick, randomFillEnabled } from "../testing";
const randomSentences = [
  "I would first identify the customer's objective and the facts that are supported by records.",
  "I would compare the available options by cost, time commitment and risk.",
  "I would check the relevant policy and explain my assumptions in plain language.",
  "I would recommend the option that best balances return and risk for this customer.",
  "I would document the decision and arrange a follow up to review the outcome.",
  "The main risk is that the customer's circumstances change, so I would plan for that.",
];
/** Temporary testing aid: a random selection of sentences, or occasionally no answer. */
const randomText = () => Math.random() < 0.15 ? "" :
  Array.from({ length: 2 + Math.floor(Math.random() * 4) }, () => pick(randomSentences)).join(" ");
import { enrolledStage1 } from "../eligibility";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { studentLimit } from "../limits";
import { createHash } from "node:crypto";
import { z } from "zod";
import { countWords, type CodeCheck, type WrittenView } from "@bfsi/validation";
import { isTester } from "../testing";
import { retryGrant, useRetryGrant } from "../retries";
import { checkCode, otherDevice, otherDeviceMessage } from "../access/codes";
import { Student } from "../student";
import { attempts, cohortId, ExamError } from "../assessment/store";
import { cases, visibleCase } from "./bank";
import {
  finishWritten,

  startWritten,
  written,
  type WrittenAttempt,
} from "./store";

const action = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("autofill"),
    revision: z.number().int().nonnegative(),
    mode: z.enum(["sample", "incomplete", "blank", "random"]).default("sample"),
  }).strict(),
  z
    .object({
      action: z.literal("visit"),
      index: z.number().int().min(0).max(2),
      revision: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      action: z.literal("save"),
      id: z.string().regex(/^c[1-3]$/),
      revision: z.number().int().nonnegative(),
      text: z.string(),
      html: z.string().max(200_000).optional(),
      marked: z.boolean(),
      saveId: z.string().uuid().optional(),
    })
    .strict(),
]);
export function stage3Routes(directStageAccess = false) {
  const router = Router();
  router.use(
    ...studentLimit("stage3", 300, 15_000),
    async (req, res, next) => {
      res.set("Cache-Control", "no-store");
      const token = req.get("Idempotency-Key") ?? "";
      if (!z.string().uuid().safeParse(token).success)
        throw new ExamError(403, "Submit Stage 2 to open Stage 3.");
      const student = await Student.findOne(
        {
          ownerHash: createHash("sha256").update(token).digest("hex"),
          ...(directStageAccess ? {
            $or: [enrolledStage1, { prototypeSession: true }],
          } : enrolledStage1),
        },
        "fullName rollNumber college prototypeSession",
      ).lean();
      if (!student)
        throw new ExamError(403, "Submit Stage 2 to open Stage 3.");
      const prototypeDirect = directStageAccess;
      const stage2 = await attempts().findOne({
        studentId: String(student._id),
        cohort: cohortId(),
        status: "submitted",
      });
      if (!prototypeDirect && !stage2?.result)
        throw new ExamError(
          403,
          "A confirmed Submit Stage 2 to open Stage 3.",
        );
      res.locals.studentId = String(student._id);
      res.locals.tester = await isTester(req);
      res.locals.stage2 = prototypeDirect ? `prototype:${cohortId()}:${student._id}` : stage2!._id;
      // One attempt per device: a running attempt can only be opened from the browser that started it.
      const running = await written().findOne(
        { stage2AttemptId: res.locals.stage2, submittedAt: { $exists: false }, expiresAt: { $gt: Date.now() } },
        { projection: { deviceHash: 1 } },
      );
      if (otherDevice(running?.deviceHash, req.get("Device-Token"))) throw new ExamError(409, otherDeviceMessage);
      res.locals.context = {
        student: {
          fullName: student.fullName,
          rollNumber: student.rollNumber,
          college: student.college,
        },
        selection: "code",
        progression: {
          simulated: stage2?.showAnswers ?? false,
          prototypeDirect,
        },
      } satisfies Omit<WrittenView, "serverNow">;
      next();
    },
  );
  async function view(
    context: Omit<WrittenView, "serverNow">,
    record: WrittenAttempt | null,
    tester = false,
  ): Promise<WrittenView> {
    if (!record) return { ...context, serverNow: Date.now() };
    const a = await finishWritten(record);
    const qs = a.submittedAt ? [] : await cases()
      .find({ version: a.version, id: { $in: a.order } })
      .toArray();
    if (!a.submittedAt && qs.length !== 3)
      throw new ExamError(503, "The assessment bank is unavailable.");
    // Students see per-attempt case aliases (c1–c3), never bank IDs, which would reveal the question set.
    const alias = (id: string) => "c" + (a.order.indexOf(id) + 1);
    return {
      ...context,
      serverNow: Date.now(),
      attempt: {
        id: a._id,
        ...(tester ? { setId: a.setId } : {}),
        index: a.index,
        revision: a.revision,
        startedAt: a.startedAt,
        expiresAt: a.expiresAt,
        submittedAt: a.submittedAt,
        // Expected answers are sent only to authorised testers (server-controlled testing mode).
        showAnswers: tester,
        questions: a.submittedAt ? [] : a.order.map(id =>
          ({ ...visibleCase(qs.find(q => q.id === id)!, tester), id: alias(id) }),
        ),
        responses: a.submittedAt ? {} : Object.fromEntries(Object.entries(a.responses).map(([id, r]) => [alias(id), r])),
      },
    };
  }
  router.get("/session", async (_req, res) =>
    res.json(
      await view(
        res.locals.context,
        await written().findOne({ stage2AttemptId: res.locals.stage2 }),
        res.locals.tester,
      ),
    ),
  );
  // Checks an access code before the student confirms the start. Nothing is consumed here.
  // Limited per student, not per network: a whole class often shares one campus IP address.
  router.post("/code", rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: "draft-7", legacyHeaders: false,
    keyGenerator: req => "code:" + (req.get("Idempotency-Key") ?? "anonymous") }), async (req, res) => {
    const code = await checkCode(3, String(req.body?.code ?? ""));
    res.json({ stage: 3, expiresAt: code.expiresAt } satisfies CodeCheck);
  });
  router.post("/start", async (req, res) => {
    const parsed = z
      .object({ code: z.string().max(20).optional(), setId: z.enum(["A", "B", "C"]).optional() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) throw new ExamError(422, "Enter your assessment code.");
    const tester = res.locals.tester as boolean;
    const resumed = await written().findOne({ stage2AttemptId: res.locals.stage2 });
    // An administrator-approved retry restarts with a different set, without a code.
    const grant = resumed ? null : await retryGrant(res.locals.studentId, 3);
    const retry = grant?.setId ? { setId: grant.setId, attemptId: grant.attemptId } : undefined;
    if (!resumed && !retry && parsed.data.setId && !tester) throw new ExamError(403, "Enter your assessment code.");
    const code = resumed || retry || !parsed.data.code ? undefined : await checkCode(3, parsed.data.code);
    if (!resumed && !retry && !code && !tester) throw new ExamError(422, "Enter your assessment code.");
    const attempt = resumed ?? await startWritten(
      res.locals.studentId,
      res.locals.stage2,
      cohortId(),
      parsed.data.setId,
      { code, tester, deviceToken: req.get("Device-Token"), retry },
    );
    if (grant) await useRetryGrant(grant.id);
    res.json(await view(res.locals.context, attempt, tester));
  });
  router.post("/:id/submit", async (req, res) => {
    const attempt = await written().findOne({
      _id: req.params.id,
      stage2AttemptId: res.locals.stage2,
    });
    if (!attempt) throw new ExamError(404, "Attempt unavailable.");
    const done = await finishWritten(attempt, true);
    kickAiMarking(); // marked automatically in the background
    res.json(await view(res.locals.context, done, res.locals.tester));
  });
  router.patch("/:id", async (req, res) => {
    const change = action.safeParse(req.body);
    if (!change.success)
      throw new ExamError(422, "Invalid written assessment update.");
    const c = change.data,
      filter = { _id: req.params.id, stage2AttemptId: res.locals.stage2 };
    const a = await written().findOne(filter);
    if (!a) throw new ExamError(404, "Attempt unavailable.");
    if (a.submittedAt || a.expiresAt <= Date.now()) {
      res.json(await view(res.locals.context, a, res.locals.tester));
      return;
    }
    // Saves name the case by its alias (c1–c3); map it back to the bank ID.
    if (c.action === "save") c.id = /^c[1-3]$/.test(c.id) ? a.order[Number(c.id.slice(1)) - 1] ?? "" : "";
    if (c.action === "save" && a.order[a.index] !== c.id)
      throw new ExamError(
        409,
        "The current question changed. Reload to continue.",
      );
    if (c.action === "autofill" && !res.locals.tester && !(c.mode === "random" && randomFillEnabled())) throw new ExamError(403, "Autofill is available only in authorised testing mode.");
    const sample = [
      "This is a sample written response for prototype testing.",
      "I would first identify the customer's objective and confirm which facts in the case are supported by records.",
      "I would compare the available options using their costs, time commitments and possible risks.",
      "Before making a recommendation, I would check the relevant policy and explain any assumptions in plain language.",
      "I would invite the customer to ask questions and confirm that they understand the proposed next step.",
      "Finally, I would record the decision, document any outstanding information, and arrange a follow up to check whether the outcome matches the customer's original objective.",
    ].join(" ");
    // Testing aid: "sample" answers every case, "incomplete" answers only the first, "blank" clears all answers.
    const update = c.action === "autofill"
      ? Object.fromEntries(a.order.flatMap((id, i) => {
          if (c.mode === "sample" && a.responses[id]?.text.trim()) return []; // keep the tester's own answers
          const text = c.mode === "random" ? randomText() : c.mode === "blank" || (c.mode === "incomplete" && i > 0) ? "" : sample;
          return [["responses." + id, { text, words: countWords(text), marked: false }]];
        }))
      : c.action === "visit"
        ? { index: c.index }
        : {
            ["responses." + c.id]: {
              text: c.text,
              ...(c.html !== undefined ? { html: sanitizeAnswerHtml(c.html) } : {}),
              marked: c.marked,
              words: countWords(c.text),
              ...(c.saveId ? { saveId: c.saveId } : {}),
            },
          };
    const saved = await written().findOneAndUpdate(
      {
        ...filter,
        revision: c.revision,
        submittedAt: { $exists: false },
        expiresAt: { $gt: Date.now() },
      },
      { $set: update, $inc: { revision: 1 } },
      { returnDocument: "after" },
    );
    if (!saved) {
      const fresh = await written().findOne(filter);
      if (fresh && (fresh.submittedAt || fresh.expiresAt <= Date.now())) {
        res.json(await view(res.locals.context, fresh, res.locals.tester));
        return;
      }
      throw new ExamError(
        409,
        "Your assessment changed in another window. Reload to continue.",
      );
    }
    res.json(await view(res.locals.context, saved, res.locals.tester));
  });
  router.use((_req, res) =>
    res
      .status(404)
      .json({ success: false, message: "Stage 3 endpoint unavailable." }),
  );
  return router;
}
