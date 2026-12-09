import {stage3Routes} from "./stage3/routes";
import {examRoutes} from "./assessment/routes";
import {ExamError} from "./assessment/store";
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { submission, college } from "@bfsi/validation";
import { Student } from "./student";
import { configure, evaluate, requirements } from "./eligibility";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function createApp(
  config: ReturnType<typeof configure>,
  origins: string[],
  proxyHops = 0,
) {
  const app = express();
  app.set("trust proxy", proxyHops);
  app.use(helmet(), cors({ origin: origins }));
  app.use("/api/v1/stage3", express.json({limit:"128kb"}), stage3Routes());
  app.use(express.json({limit:"8kb"}));
  const version = config.mode === "academic" ? config.rules.version : "prototype-ug-2";
  app.use("/api/v1/stage2/exam",examRoutes(config.mode,version));
  app.get("/api/v1/stage1/requirements", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ requirements: requirements(config) });
  });
  app.post("/api/v1/stage2/access", rateLimit({windowMs: 60000, limit: 60}), async (req, res) => {
    const token = req.get("Idempotency-Key");
    const allowed = token && await Student.exists({
      ownerHash: hash(token),
      "academicQualifications.undergraduate.completed":true,
      "screening.stage1.ruleVersion": version,
      "screening.stage1.screeningMode": config.mode,
      "screening.stage1.canProceedToStage2": true,
    });
    res.set("Cache-Control","no-store").status(allowed ? 200 : 403).json({allowed: !!allowed});
  });
  app.get("/api/v1/health", (_req, res) => {
    const ready = mongoose.connection.readyState === 1;
    res
      .status(ready ? 200 : 503)
      .json({ status: ready ? "ok" : "unavailable" });
  });
  app.post(
    "/api/v1/stage1/submit",
    rateLimit({
      windowMs: 60000,
      limit: 40,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: {
        success: false,
        message: "Too many attempts. Try again in one minute.",
      },
    }),
    async (req, res) => {
      const parsed = submission.safeParse(req.body);
      if (!parsed.success) {
        res
          .status(422)
          .json({
            success: false,
            message: "Review the highlighted fields.",
            errors: parsed.error.flatten().fieldErrors,
          });
        return;
      }
      const token = req.get("Idempotency-Key") || "";
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          token,
        )
      ) {
        res
          .status(400)
          .json({
            success: false,
            message: "A valid submission key is required.",
          });
        return;
      }
      if (mongoose.connection.readyState !== 1) {
        res
          .status(503)
          .json({
            success: false,
            message: "Storage is temporarily unavailable. Please retry.",
          });
        return;
      }
      const s = parsed.data,
        ownerHash = hash(token);
      const degree = (d: "undergraduate" | "mba") => ({
        completed: s[`${d}Completed`],
        cgpa: s[`${d}CGPA`] ?? null,
        gradingScale: s[`${d}CGPAScale`] ?? null,
      });
      const academicQualifications = {
        class10Percentage: s.class10Percentage,
        class11Percentage: s.class11Percentage,
        class12Percentage: s.class12Percentage,
        undergraduate: degree("undergraduate"),
        mba: degree("mba"),
      };
      const profile = {
        fullName: s.fullName,
        rollNumber: s.rollNumber,
        college,
        rollKey: s.rollNumber.toUpperCase(),
        academicQualifications,
      };
      const requestHash = hash(JSON.stringify(profile));
      const existing = await Student.findOne({ ownerHash });
      const reply = (doc: InstanceType<typeof Student>, status: number) => {
        const r = doc.screening!.stage1!;
        res
          .status(status)
          .json({
            success: true,
            studentId: doc.id,
            stage1Status: r.status,
            screeningMode: r.screeningMode,
            academicEligibility: r.academicEligibility,
            canProceedToStage2: r.canProceedToStage2,
            eligibilityReasons: r.eligibilityReasons,
            message: "Academic details submitted successfully.",
          });
      };
      if (existing?.requestHash === requestHash && existing.screening?.stage1?.ruleVersion === version && existing.screening.stage1.screeningMode === config.mode) {
        reply(existing, 200);
        return;
      }
      const result = evaluate(s, config);
      const record = {
        ...profile,
        requestHash,
        ownerHash,
        screening: { stage1: { ...result, submittedAt: new Date() } },
        currentStage: result.canProceedToStage2 ? 2 : 1,
      };
      if (existing) {
        const updated = await Student.findOneAndUpdate(
          {
            _id: existing._id,
            ownerHash,
            requestHash: existing.requestHash,
            $or: [{"screening.stage1.academicEligibility": "ineligible"}, {"screening.stage1.ruleVersion": {$ne: version}}, {"screening.stage1.screeningMode": {$ne: config.mode}}],
          },
          { $set: record },
          { new: true },
        );
        if (updated) {
          reply(updated, 200);
          return;
        }
      } else {
        try {
          reply(await Student.create(record), 201);
          return;
        } catch (err) {
          if ((err as { code?: number }).code !== 11000) throw err;
          const replay = await Student.findOne({ ownerHash, requestHash });
          if (replay) {
            reply(replay, 200);
            return;
          }
        }
      }
      res
        .status(409)
        .json({
          success: false,
          message:
            "This submission conflicts with an existing record. Check your demonstration roll number.",
        });
    },
  );
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if(err instanceof ExamError){res.status(err.status).json({success:false,message:err.message});return;}
    if (err.message === "UNSUPPORTED_SCALE") {
      res
        .status(503)
        .json({
          success: false,
          message:
            "Academic criteria for this grading scale require administrator configuration.",
        });
      return;
    }
    const status = err.status === 413 ? 413 : err.status === 400 ? 400 : 503;
    res
      .status(status)
      .json({
        success: false,
        message:
          status === 503
            ? "The screening service is temporarily unavailable. Please retry."
            : "The submitted request could not be read.",
      });
  };
  app.use(errors);
  return app;
}
