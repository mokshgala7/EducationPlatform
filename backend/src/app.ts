import { prototypeSession } from "./prototype";
import { stage4Routes } from "./stage4/routes";
import {stage3Routes} from "./stage3/routes";
import { diagramRoute, examRoutes } from "./assessment/routes";
import { adminAuthRoutes, adminRoutes } from "./admin/routes";
import { studentRetryRoutes, initRetries } from "./retries";
import { progressRoutes } from "./progress";
import { initAdminAuth } from "./admin/auth";
import { initAudit } from "./admin/audit";
import { proctoringRoutes } from "./proctoring/routes";
import { resultRoutes } from "./results";
import {ExamError} from "./assessment/store";
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import helmet from "helmet";
import { studentLimit } from "./limits";
import { blockAgents } from "./agentBlock";
import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { ageOn, submission, college, convertGraduation, graduationConversion, mobileDigits, normaliseEmail } from "@bfsi/validation";
import { Student } from "./student";
import { configure, enrolledStage1, evaluate, openEnrollmentVersion } from "./eligibility";
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function createApp(
  config: ReturnType<typeof configure>,
  origins: string[],
  proxyHops = 0,
  directStageAccess = process.env.PROTOTYPE_DIRECT_STAGE_ACCESS === "true",
) {
  const conversions = graduationConversion.array().parse(JSON.parse(process.env.GRADUATION_CONVERSIONS_JSON || "[]"));
  if (new Set(conversions.map(rule => rule.university)).size !== conversions.length)
    throw new Error("Duplicate graduation conversion university.");
  const app = express();
  app.set("trust proxy", proxyHops);
  app.use(helmet(), cors({ origin: origins }), blockAgents);
  app.use("/api/v1/stage3", express.json({limit:"128kb"}), stage3Routes(directStageAccess));
  // Indexes for administrator accounts, the activity log and retry requests are created once per process.
  let portalIndexes: Promise<unknown> | undefined;
  const portalReady: express.RequestHandler = async (_req, _res, next) => {
    portalIndexes ??= Promise.all([initAdminAuth(), initAudit(), initRetries()]).catch(error => { portalIndexes = undefined; throw error; });
    await portalIndexes;
    next();
  };
  app.use("/api/v1/admin/auth", express.json({limit:"8kb"}), portalReady, adminAuthRoutes());
  app.use("/api/v1/admin", express.json({limit:"64kb"}), portalReady, adminRoutes());
  app.use("/api/v1/retry", express.json({limit:"8kb"}), portalReady, studentRetryRoutes());
  app.use("/api/v1/proctoring", proctoringRoutes(directStageAccess));
  app.use(express.json({limit:"8kb"}));
  app.use("/api/v1/prototype", prototypeSession(directStageAccess));
  app.use("/api/v1/stage4", stage4Routes(directStageAccess));
  app.get("/api/v1/stage2/visual/:attemptId/:alias{/:option}", ...studentLimit("visual", 600, 30_000, { student: req => String(req.params.attemptId) }), diagramRoute);
  app.use("/api/v1/stage2/exam", examRoutes(directStageAccess));
  app.use("/api/v1/results", resultRoutes(directStageAccess));
  app.use("/api/v1/progress", progressRoutes(directStageAccess));
  app.get("/api/v1/stage1/requirements", (_req, res) => {
    res.set("Cache-Control", "no-store").json({ requirements: [], conversions });
  });
  app.post("/api/v1/stage2/access", ...studentLimit("access", 60, 3_000), async (req, res) => {
    const token = req.get("Idempotency-Key");
    const allowed = token && await Student.exists({
      ownerHash: hash(token),
      ...enrolledStage1,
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
    // Per student, not per network: a whole class often registers from one campus IP address.
    ...studentLimit("register", 10, 600, {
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
        class12Percentage: s.class12Percentage,
        undergraduate: {
          ...degree("undergraduate"),
          conversionUniversity: s.undergraduateConversionUniversity,
          equivalentPercentage: s.undergraduateConversionUniversity
            ? convertGraduation(conversions.find(rule => rule.university === s.undergraduateConversionUniversity),
              s.undergraduateCGPA ?? undefined, s.undergraduateCGPAScale ?? undefined)
            : s.undergraduateEquivalentPercentage,
        },
        mba: degree("mba"),
      };
      const registration = {
        dateOfBirth: s.dateOfBirth,
        age: ageOn(s.dateOfBirth)!,
        gender: s.gender,
        email: s.email,
        emailKey: normaliseEmail(s.email),
        mobile: s.mobile,
        mobileKey: mobileDigits(s.mobile),
        city: s.city,
        state: s.state,
        institution: s.institution,
        degree: s.degree,
        ...(s.degreeOther ? { degreeOther: s.degreeOther } : {}),
        specialisation: s.specialisation,
        graduationYear: s.graduationYear,
        currentStatus: s.currentStatus,
      };
      const profile = {
        fullName: s.fullName,
        rollNumber: s.rollNumber,
        college,
        rollKey: s.rollNumber.toUpperCase(),
        academicQualifications,
        registration,
      };
      // The age is derived from the date of birth, so it does not make a repeated submission look different.
      const requestHash = hash(JSON.stringify({ ...profile, registration: { ...registration, age: undefined } }));
      const duplicate = await Student.findOne({
        ownerHash: { $ne: ownerHash },
        $or: [{ "registration.emailKey": registration.emailKey }, { "registration.mobileKey": registration.mobileKey }],
      }, "registration.emailKey").lean();
      if (duplicate) {
        const field = duplicate.registration?.emailKey === registration.emailKey ? "email" : "mobile";
        res.status(409).json({
          success: false,
          message: "A registration with this " + (field === "email" ? "email address" : "mobile number") + " already exists.",
          errors: { [field]: ["Already registered."] },
        });
        return;
      }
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
      if (existing?.requestHash === requestHash && existing.screening?.stage1?.ruleVersion === openEnrollmentVersion && existing.screening.stage1.screeningMode === config.mode) {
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
            $or: [{"screening.stage1.academicEligibility": "ineligible"}, {"screening.stage1.ruleVersion": {$ne: openEnrollmentVersion}}, {"screening.stage1.screeningMode": {$ne: config.mode}}],
          },
          { $set: {
            fullName: record.fullName, rollNumber: record.rollNumber, rollKey: record.rollKey,
            college: record.college, requestHash, ownerHash,
            "academicQualifications.class10Percentage": academicQualifications.class10Percentage,
            "academicQualifications.class12Percentage": academicQualifications.class12Percentage,
            "academicQualifications.undergraduate": academicQualifications.undergraduate,
            "academicQualifications.mba": academicQualifications.mba,
            registration,
            "screening.stage1": record.screening.stage1,
          }, $max: { currentStage: 2 } },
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
            "This registration conflicts with an existing record. Check your roll number, email address and mobile number.",
        });
    },
  );
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if(err instanceof ExamError){res.status(err.status).json({success:false,message:err.message});return;}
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
  // Unknown API paths answer in JSON, like every other API response.
  app.use("/api", (_req, res) => { res.status(404).json({ success: false, message: "Not found." }); });
  app.use(errors);
  return app;
}
