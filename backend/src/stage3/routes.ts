import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { createHash } from "node:crypto";
import { z } from "zod";
import { countWords, type WrittenView } from "@bfsi/validation";
import { Student } from "../student";
import { attempts, cohortId, ExamError } from "../assessment/store";
import { cases, visibleCase } from "./bank";
import {
  finishWritten,
  setPolicy,
  startWritten,
  written,
  type WrittenAttempt,
} from "./store";

const action = z.discriminatedUnion("action", [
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
      id: z.string().regex(/^[ABC][123]$/),
      revision: z.number().int().nonnegative(),
      text: z.string(),
      marked: z.boolean(),
      saveId: z.string().uuid().optional(),
    })
    .strict(),
]);
export function stage3Routes() {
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
        throw new ExamError(403, "Stage 2 qualification is required.");
      const student = await Student.findOne(
        {
          ownerHash: createHash("sha256").update(token).digest("hex"),
          "screening.stage1.canProceedToStage2": true,
        },
        "fullName rollNumber college screening.stage1.academicEligibility",
      ).lean();
      if (!student)
        throw new ExamError(403, "Stage 2 qualification is required.");
      const stage2 = await attempts().findOne({
        studentId: String(student._id),
        cohort: cohortId(),
        status: "submitted",
        "qualification.status": "qualified",
      });
      if (!stage2?.result)
        throw new ExamError(
          403,
          "A confirmed Stage 2 qualification is required.",
        );
      res.locals.studentId = String(student._id);
      res.locals.stage2 = stage2._id;
      res.locals.context = {
        student: {
          fullName: student.fullName,
          rollNumber: student.rollNumber,
          college: student.college,
        },
        selection: setPolicy(),
        progression: {
          academic:
            student.screening?.stage1?.academicEligibility ?? "completed",
          stage2Marks: stage2.result.total,
          categories: stage2.result.categories,
          qualification: "qualified",
          simulated: stage2.showAnswers,
        },
      } satisfies Omit<WrittenView, "serverNow">;
      next();
    },
  );
  async function view(
    context: Omit<WrittenView, "serverNow">,
    record: WrittenAttempt | null,
  ): Promise<WrittenView> {
    if (!record) return { ...context, serverNow: Date.now() };
    const a = await finishWritten(record);
    const qs = await cases()
      .find({ version: a.version, id: { $in: a.order } })
      .toArray();
    if (qs.length !== 3)
      throw new ExamError(503, "The assessment bank is unavailable.");
    return {
      ...context,
      serverNow: Date.now(),
      attempt: {
        id: a._id,
        setId: a.setId,
        index: a.index,
        revision: a.revision,
        startedAt: a.startedAt,
        expiresAt: a.expiresAt,
        submittedAt: a.submittedAt,
        showAnswers: a.showAnswers,
        questions: a.order.map((id) =>
          visibleCase(
            qs.find((q) => q.id === id)!,
            a.showAnswers || !!a.submittedAt,
          ),
        ),
        responses: a.responses,
        evaluation: a.evaluation,
      },
    };
  }
  router.get("/session", async (_req, res) =>
    res.json(
      await view(
        res.locals.context,
        await written().findOne({ stage2AttemptId: res.locals.stage2 }),
      ),
    ),
  );
  router.post("/start", async (req, res) => {
    const parsed = z
      .object({ setId: z.enum(["A", "B", "C"]).optional() })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) throw new ExamError(422, "Choose Set A, B or C.");
    res.json(
      await view(
        res.locals.context,
        await startWritten(
          res.locals.studentId,
          res.locals.stage2,
          cohortId(),
          parsed.data.setId,
        ),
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
      await view(res.locals.context, await finishWritten(attempt, true)),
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
      res.json(await view(res.locals.context, a));
      return;
    }
    if (c.action === "save" && a.order[a.index] !== c.id)
      throw new ExamError(
        409,
        "The current question changed. Reload to continue.",
      );
    const update =
      c.action === "visit"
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
        res.json(await view(res.locals.context, fresh));
        return;
      }
      throw new ExamError(
        409,
        "Your assessment changed in another window. Reload to continue.",
      );
    }
    res.json(await view(res.locals.context, saved));
  });
  router.use((_req, res) =>
    res
      .status(404)
      .json({ success: false, message: "Stage 3 endpoint unavailable." }),
  );
  return router;
}
