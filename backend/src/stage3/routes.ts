import { scoringConfig } from "../scoring/config";
import { stage3For } from "../scoring/report";
import { display } from "../scoring/rational";
import { developerReviewLimit, requireDeveloperKey } from "../developerReview";
import { enrolledStage1 } from "../eligibility";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { createHash } from "node:crypto";
import { z } from "zod";
import { countWords, type CodeCheck, type WrittenView, type WrittenReview } from "@bfsi/validation";
import { isTester } from "../testing";
import { checkCode } from "../access/codes";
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
    mode: z.enum(["sample", "incomplete", "blank"]).default("sample"),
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
      marked: z.boolean(),
      saveId: z.string().uuid().optional(),
    })
    .strict(),
]);
function stage3Summary(a: WrittenAttempt) {
  const cfg = scoringConfig();
  const scores = cfg ? stage3For(cfg, a) : null;
  return { score10: display(scores?.score10 ?? null), learningAbility: display(scores?.P12 ?? null), criticalThinking: display(scores?.P11 ?? null) };
}
export function stage3Routes(directStageAccess = false) {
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
      res.locals.tester = isTester(req);
      res.locals.stage2 = prototypeDirect ? `prototype:${cohortId()}:${student._id}` : stage2!._id;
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
  router.post("/review", developerReviewLimit, requireDeveloperKey, async (_req, res) => {
    const record = await written().findOne({ stage2AttemptId: res.locals.stage2 });
    if (!record) throw new ExamError(403, "Review opens after Stage 3 submission.");
    const a = await finishWritten(record);
    if (!a.submittedAt || !a.evaluation) throw new ExamError(403, "Review opens after Stage 3 submission.");
    const words = Object.values(a.responses).map(response => response.words);
    res.json({
      student: res.locals.context.student,
      ...stage3Summary(a),
      answered: words.filter(count => count > 0).length,
      words: words.reduce((sum, count) => sum + count, 0),
      feedback: a.evaluation.feedback, strengths: a.evaluation.strengths, improvements: a.evaluation.improvements,
    } satisfies WrittenReview);
  });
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
    if (!resumed && parsed.data.setId && !tester) throw new ExamError(403, "Enter your assessment code.");
    const code = resumed || !parsed.data.code ? undefined : await checkCode(3, parsed.data.code);
    if (!resumed && !code && !tester) throw new ExamError(422, "Enter your assessment code.");
    res.json(
      await view(
        res.locals.context,
        resumed ?? await startWritten(
          res.locals.studentId,
          res.locals.stage2,
          cohortId(),
          parsed.data.setId,
          { code, tester, deviceToken: req.get("Device-Token") },
        ),
        tester,
      ),
    );
  });
  router.post("/:id/submit", async (req, res) => {
    const attempt = await written().findOne({
      _id: req.params.id,
      stage2AttemptId: res.locals.stage2,
    });
    if (!attempt) throw new ExamError(404, "Attempt unavailable.");
    res.json(
      await view(res.locals.context, await finishWritten(attempt, true), res.locals.tester),
    );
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
    if (c.action === "autofill" && !res.locals.tester) throw new ExamError(403, "Autofill is available only in authorised testing mode.");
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
          const text = c.mode === "blank" || (c.mode === "incomplete" && i > 0) ? "" : sample;
          return [["responses." + id, { text, words: countWords(text), marked: false }]];
        }))
      : c.action === "visit"
        ? { index: c.index }
        : {
            ["responses." + c.id]: {
              text: c.text,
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
