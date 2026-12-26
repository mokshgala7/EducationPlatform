import { syntheticCandidates, syntheticDetail } from "./synthetic";
import { listQuestions, questionEdit, saveQuestion } from "./questions";
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { adminPermissions, adminRoles, type AdminSessionView, type AdminUserRow, type CandidateQuery } from "@bfsi/validation";
import { ExamError } from "../assessment/store";
import { dashboard, refreshFinalReport } from "../scoring/report";
import { sendResultsEmail } from "../mail/results";
import { courseStudents, setCourseStatus } from "./course";
import { courseStatuses } from "@bfsi/validation";
import { evaluationQueue, evaluationView, recordEvaluation } from "../stage3/evaluation";
import { aiEnabled, retryAiMarking } from "../stage3/ai";
import { adminProctoring, deleteProctoring } from "../proctoring/store";
import { generateCode, listCodes, revokeCode } from "../access/codes";
import { pilotExport, studentRecord } from "./students";
import {
  adminUsers, allow, bearer, can, changePassword, createAdmin, requireAdmin, resetAdminPassword, signIn, signOut,
  actorForToken, validPassword, passwordRule, type AdminActor, type AdminUser,
} from "./auth";
import { audit, auditPage } from "./audit";
import { candidateDetail, candidatePage, deleteCandidateData, portalDashboard, resolveStudent } from "./portal";
import { decideRetry, retryViews } from "../retries";

const sessionView = (actor: AdminActor): AdminSessionView => ({
  id: actor.id, email: actor.email, name: actor.name, role: actor.role, mustChangePassword: actor.mustChangePassword,
  permissions: [...adminPermissions[actor.role]],
});

/** Sign-in endpoints of the admin portal (no session required). */
export function adminAuthRoutes() {
  const router = Router();
  router.use((_req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
  const signInLimit = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: "draft-7", legacyHeaders: false,
    message: { success: false, message: "Too many sign-in attempts. Try again in one minute." } });
  router.post("/login", signInLimit, async (req, res) => {
    const body = z.object({ email: z.string().trim().email().max(200), password: z.string().min(1).max(200) }).strict().safeParse(req.body);
    if (!body.success) throw new ExamError(422, "Enter your email and password.");
    try {
      const { token, admin } = await signIn(body.data.email, body.data.password);
      await audit(admin, "admin.signed_in");
      res.json({ token, admin: sessionView(admin) });
    } catch (error) {
      await audit({ id: "unknown", email: body.data.email.toLowerCase(), name: "Unknown" }, "admin.sign_in_failed", { outcome: "failure" });
      throw error;
    }
  });
  // Session check and password change also work while a one-time password is still active.
  router.post("/me", async (req, res) => {
    const actor = await actorForToken(bearer(req));
    if (!actor) throw new ExamError(401, "Sign in to the admin portal.");
    res.json(sessionView(actor));
  });
  router.post("/password", signInLimit, async (req, res) => {
    const token = bearer(req);
    const actor = await actorForToken(token);
    if (!actor || !token) throw new ExamError(401, "Sign in to the admin portal.");
    const body = z.object({ current: z.string().min(1).max(200), next: z.string().max(200) }).strict().safeParse(req.body);
    if (!body.success) throw new ExamError(422, passwordRule);
    await changePassword(actor, body.data.current, body.data.next, token);
    await audit(actor, "admin.password_changed");
    res.json(sessionView({ ...actor, mustChangePassword: false }));
  });
  router.post("/logout", async (req, res) => {
    const token = bearer(req);
    if (token) await signOut(token);
    res.json({ ok: true });
  });
  return router;
}

/** Administrator API. Every route requires a signed-in administrator; each action also checks the role. */
export function adminRoutes() {
  const router = Router();
  router.use(rateLimit({ windowMs: 60_000, limit: 240, standardHeaders: "draft-7", legacyHeaders: false }), requireAdmin);
  const actorOf = (res: { locals: Record<string, unknown> }) => res.locals.actor as AdminActor;
  const id = z.string().min(1).max(64).regex(/^[\w:-]+$/);
  const studentParam = async (value: string) => {
    const parsed = id.safeParse(value);
    if (!parsed.success) throw new ExamError(422, "Invalid student.");
    return resolveStudent(parsed.data);
  };

  // ---- Assessment questions (wording and answer keys only)
  router.post("/questions", allow("questions"), async (req, res) => {
    const stage = z.union([z.literal(2), z.literal(3), z.literal(4)]).safeParse(req.body?.stage);
    if (!stage.success) throw new ExamError(422, "Choose Stage 2, 3 or 4.");
    res.json(await listQuestions(stage.data));
  });
  router.post("/questions/save", allow("questions"), async (req, res) => {
    const body = questionEdit.safeParse(req.body);
    if (!body.success) throw new ExamError(422, body.error.issues[0]?.message ?? "Invalid question.");
    res.json(await saveQuestion(body.data, actorOf(res)));
  });

  // ---- Dashboard and candidates
  router.post("/portal/dashboard", allow("view"), async (req, res) => {
    res.json(await portalDashboard(req.body?.includeTests === true));
  });
  // Classification lists and the per-student record (used by scripts and automated checks).
  router.post("/dashboard", allow("view"), async (_req, res) => {
    res.json(await dashboard());
  });
  router.post("/students/:studentId", allow("view"), async (req, res) => {
    res.json(await studentRecord(await studentParam(String(req.params.studentId))));
  });
  router.post("/synthetic-candidates", allow("view"), async (_req, res) => {
    res.json({ snapshot: await syntheticCandidates() });
  });
  router.post("/candidates", allow("view"), async (req, res) => {
    const query = z.object({
      includeTests: z.boolean().optional(),
      q: z.string().max(100).optional(),
      status: z.enum(["all", "completed", "pending_evaluation", "incomplete", "retry_requested", "registered"]).optional(),
      classification: z.enum(["all", "PLUS_PLUS", "PLUS_MINUS", "MINUS_PLUS", "MINUS_MINUS", "INSUFFICIENT", "BOUNDARY"]).optional(),
      from: z.string().max(10).optional(), to: z.string().max(10).optional(),
      page: z.number().int().min(1).max(10_000).optional(), pageSize: z.number().int().min(5).max(100).optional(),
      sort: z.enum(["score_asc", "score_desc"]).optional(),
    }).strict().safeParse(req.body ?? {});
    if (!query.success) throw new ExamError(422, "Invalid candidate filter.");
    res.json(await candidatePage(query.data as CandidateQuery));
  });
  router.post("/candidates/:studentId", allow("view"), async (req, res) => {
    const test = await syntheticDetail(String(req.params.studentId));
    res.json(test ?? await candidateDetail(await studentParam(String(req.params.studentId))));
  });
  router.post("/reports/:studentId", allow("view"), async (req, res) => {
    const test = await syntheticDetail(String(req.params.studentId));
    if (test) { res.json(test.report); return; }
    const state = await refreshFinalReport(await studentParam(String(req.params.studentId)));
    if (!state.report) throw new ExamError(409, state.status === "AWAITING_STAGE3_EVALUATION"
      ? "The final report is generated after Stage 3 is evaluated."
      : "The final report is generated after all four stages are complete.");
    res.json(state.report);
  });
  // ---- Personality Development Course
  router.post("/course", allow("view"), async (_req, res) => {
    res.json(await courseStudents());
  });
  router.post("/course/:studentId/status", allow("evaluate"), async (req, res) => {
    const body = z.object({ status: z.enum(courseStatuses), note: z.string().max(300).optional() }).strict().safeParse(req.body ?? {});
    if (!body.success) throw new ExamError(422, "Choose a valid course status.");
    await setCourseStatus(await studentParam(String(req.params.studentId)), body.data.status, body.data.note, actorOf(res));
    res.json(await courseStudents());
  });
  // ---- Results email: resend to the student's registered address.
  router.post("/candidates/:studentId/email-results", allow("evaluate"), async (req, res) => {
    const studentId = await studentParam(String(req.params.studentId));
    const result = await sendResultsEmail(studentId, true);
    if (result.status === "not_ready") throw new ExamError(409, "The results are emailed once all four stages are complete and Stage 3 is evaluated.");
    if (result.status === "not_configured") throw new ExamError(503, "Email sending is not set up on the server.");
    if (result.status === "no_email") throw new ExamError(409, "This candidate did not register an email address.");
    await audit(actorOf(res), "results.emailed", { studentId, details: result.status === "sent" ? "Results emailed" : "Email failed: " + (result.error ?? "") });
    res.json(result);
  });
  // ---- Permanent deletion (Super Admin). The administrator types the candidate's display ID to confirm.
  const confirmDeletion = async (req: { params: Record<string, string>; body: unknown }) => {
    const studentId = await studentParam(String(req.params.studentId));
    const body = z.object({ confirm: z.string().max(40), scope: z.union([z.literal("all"), z.literal(2), z.literal(3), z.literal(4)]).optional() })
      .strict().safeParse(req.body);
    const expected = "BS-" + studentId.slice(-8).toUpperCase();
    if (!body.success || body.data.confirm.trim().toUpperCase() !== expected)
      throw new ExamError(422, `Type the candidate ID ${expected} to confirm.`);
    return { studentId, scope: body.data.scope ?? "all" as const };
  };
  router.post("/candidates/:studentId/delete-responses", allow("delete"), async (req, res) => {
    const { studentId, scope } = await confirmDeletion(req as never);
    res.json({ removed: await deleteCandidateData(studentId, scope, false, actorOf(res)) });
  });
  router.post("/candidates/:studentId/remove", allow("delete"), async (req, res) => {
    const { studentId } = await confirmDeletion(req as never);
    res.json({ removed: await deleteCandidateData(studentId, "all", true, actorOf(res)) });
  });

  // ---- Stage 3 evaluation
  router.post("/stage3/queue", allow("evaluate"), async (_req, res) => {
    res.json(await evaluationQueue());
  });
  router.post("/stage3/:attemptId", allow("evaluate"), async (req, res) => {
    const attemptId = z.string().uuid().safeParse(req.params.attemptId);
    if (!attemptId.success) throw new ExamError(422, "Invalid attempt.");
    res.json(await evaluationView(attemptId.data));
  });
  router.post("/stage3/:attemptId/ai-retry", allow("evaluate"), async (req, res) => {
    const attemptId = z.string().uuid().safeParse(req.params.attemptId);
    if (!attemptId.success) throw new ExamError(422, "Invalid attempt.");
    if (!aiEnabled()) throw new ExamError(503, "AI marking is not set up: the Claude API key is missing on the server.");
    if (!await retryAiMarking(attemptId.data)) throw new ExamError(409, "This attempt is not waiting for marking.");
    await audit(actorOf(res), "stage3.ai_retry", { target: attemptId.data });
    res.json(await evaluationView(attemptId.data));
  });
  router.post("/stage3/:attemptId/evaluate", allow("evaluate"), async (req, res) => {
    const attemptId = z.string().uuid().safeParse(req.params.attemptId);
    if (!attemptId.success) throw new ExamError(422, "Invalid attempt.");
    const actor = actorOf(res);
    // The evaluator is the signed-in administrator; only the service key may name one.
    const evaluator = actor.service ? req.body?.evaluator : `${actor.name} (${actor.email})`;
    let studentId: string | undefined;
    try {
      studentId = await recordEvaluation({ ...req.body, evaluator, attemptId: attemptId.data, method: "admin-interface-levels" }, actor.id);
    } catch (error) {
      if (error instanceof z.ZodError) throw new ExamError(422, error.issues.some(i => i.path[0] === "evaluator")
        ? "Enter the evaluator's name."
        : "Select an approach and five criterion levels for every answered case.");
      throw error;
    }
    await audit(actor, req.body?.reason ? "stage3.revised" : "stage3.evaluated", { studentId: studentId ?? null, target: attemptId.data });
    res.json(await evaluationView(attemptId.data));
  });

  // ---- Stage 2 and Stage 3 access codes
  router.post("/codes", allow("codes"), async (_req, res) => {
    res.json(await listCodes());
  });
  router.post("/codes/generate", allow("codes"), async (req, res) => {
    const body = z.object({ stage: z.union([z.literal(2), z.literal(3)]), setId: z.enum(["A", "B", "C"]) }).strict().safeParse(req.body);
    if (!body.success) throw new ExamError(422, "Choose Stage 2 or Stage 3 and Set A, B or C.");
    const code = await generateCode(body.data.stage, body.data.setId, actorOf(res).email);
    await audit(actorOf(res), "code.generated", { target: code._id, details: `Stage ${body.data.stage}` });
    res.json(await listCodes());
  });
  router.post("/codes/:code/revoke", allow("codes"), async (req, res) => {
    const code = z.string().min(4).max(20).regex(/^[A-Za-z0-9-]+$/).safeParse(req.params.code);
    if (!code.success) throw new ExamError(422, "Invalid code.");
    await revokeCode(code.data, actorOf(res).email);
    await audit(actorOf(res), "code.revoked", { target: code.data.toUpperCase() });
    res.json(await listCodes());
  });

  // ---- Retry approvals
  router.post("/retries", allow("view"), async (req, res) => {
    const status = z.enum(["pending", "approved", "rejected", "used"]).optional().safeParse(req.body?.status);
    res.json(await retryViews(status.success && status.data ? { status: status.data } : {}));
  });
  router.post("/retries/:id/:decision", allow("retries"), async (req, res) => {
    const retryId = z.string().uuid().safeParse(req.params.id);
    const decision = z.enum(["approve", "reject"]).safeParse(req.params.decision);
    const note = z.string().trim().max(500).default("").safeParse(req.body?.note ?? "");
    if (!retryId.success || !decision.success || !note.success) throw new ExamError(422, "Invalid retry decision.");
    await decideRetry(retryId.data, decision.data === "approve", actorOf(res), note.data);
    res.json(await retryViews());
  });

  // ---- Proctoring, activity, export
  router.post("/proctoring/:studentId", allow("view"), async (req, res) => {
    res.json(await adminProctoring(await studentParam(String(req.params.studentId))));
  });
  router.post("/proctoring/:studentId/delete", allow("delete"), async (req, res) => {
    const studentId = await studentParam(String(req.params.studentId));
    const body = z.object({ confirm: z.literal("DELETE") }).strict().safeParse(req.body);
    if (!body.success) throw new ExamError(422, "Type DELETE to confirm.");
    const removed = await deleteProctoring(studentId, actorOf(res).id);
    await audit(actorOf(res), "proctoring.deleted", { studentId, details: `${removed.events} events` });
    res.json({ ...removed, proctoring: await adminProctoring(studentId) });
  });
  router.post("/audit", allow("view"), async (req, res) => {
    const before = z.number().int().positive().optional().safeParse(req.body?.before);
    res.json(await auditPage({ before: before.success ? before.data : undefined, limit: 100 }));
  });
  router.post("/export", allow("export"), async (_req, res) => {
    await audit(actorOf(res), "pilot.exported");
    res.json(await pilotExport());
  });

  // ---- Administrator management (Super Admin)
  const userRow = (u: AdminUser): AdminUserRow => ({
    id: u._id, email: u.email, name: u.name, role: u.role, disabled: u.disabled, mustChangePassword: u.mustChangePassword,
    createdAt: u.createdAt, lastLoginAt: u.lastLoginAt ?? null,
  });
  const listUsers = async () => (await adminUsers().find({}).sort({ createdAt: 1 }).toArray()).map(userRow);
  router.post("/users", allow("manage_admins"), async (_req, res) => {
    res.json(await listUsers());
  });
  router.post("/users/create", allow("manage_admins"), async (req, res) => {
    const body = z.object({ email: z.string().trim().email().max(200), name: z.string().trim().min(1).max(100), role: z.enum(adminRoles) })
      .strict().safeParse(req.body);
    if (!body.success) throw new ExamError(422, "Enter a name, a valid email and a role.");
    const { user, password } = await createAdmin(body.data, actorOf(res).email);
    await audit(actorOf(res), "admin.created", { target: user.email, details: user.role });
    res.json({ users: await listUsers(), oneTimePassword: password, email: user.email });
  });
  router.post("/users/:id/update", allow("manage_admins"), async (req, res) => {
    const target = z.string().uuid().safeParse(req.params.id);
    const body = z.object({ role: z.enum(adminRoles).optional(), disabled: z.boolean().optional() }).strict().safeParse(req.body);
    if (!target.success || !body.success) throw new ExamError(422, "Invalid administrator change.");
    const actor = actorOf(res);
    if (target.data === actor.id && (body.data.disabled || (body.data.role && body.data.role !== "super_admin")))
      throw new ExamError(409, "You cannot disable or demote your own account.");
    const user = await adminUsers().findOne({ _id: target.data });
    if (!user) throw new ExamError(404, "Administrator not found.");
    const losingSuper = user.role === "super_admin" && !user.disabled && (body.data.disabled || (body.data.role && body.data.role !== "super_admin"));
    if (losingSuper && await adminUsers().countDocuments({ role: "super_admin", disabled: false }) <= 1)
      throw new ExamError(409, "At least one active Super Admin is required.");
    await adminUsers().updateOne({ _id: user._id }, { $set: body.data });
    if (body.data.disabled) await adminSessions().deleteMany({ adminId: user._id });
    await audit(actor, "admin.updated", { target: user.email, details: JSON.stringify(body.data) });
    res.json(await listUsers());
  });
  router.post("/users/:id/reset-password", allow("manage_admins"), async (req, res) => {
    const target = z.string().uuid().safeParse(req.params.id);
    if (!target.success) throw new ExamError(422, "Invalid administrator.");
    const user = await adminUsers().findOne({ _id: target.data });
    if (!user) throw new ExamError(404, "Administrator not found.");
    const password = await resetAdminPassword(user._id);
    await audit(actorOf(res), "admin.password_reset", { target: user.email });
    res.json({ users: await listUsers(), oneTimePassword: password, email: user.email });
  });
  router.post("/session", async (_req, res) => {
    const actor = actorOf(res);
    res.json({ ...sessionView(actor), canDelete: can(actor, "delete") });
  });
  return router;
}
const adminSessions = () => adminUsers().db.collection("adminSessions");
export { validPassword };
