/**
 * Results emails: once a student's final report exists (all four stages done and Stage 3 evaluated),
 * the student is emailed their 20 parameter scores, the same allow-list the student results page shows.
 * Category scores, the combined score, the classification and admin remarks are never included.
 *
 * Mail goes through a Gmail account using an app password, read from backend/private/mail.env
 * (git-ignored) or from the environment. Without those settings nothing is sent and the status says so.
 */
import { radarPng } from "./radar";
import { createHash } from "node:crypto";
import path from "node:path";
import dotenv from "dotenv";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import type { ResultEmailStatus } from "@bfsi/validation";
import { Student } from "../student";
import { refreshFinalReport } from "../scoring/report";
import { scoringConfig } from "../scoring/config";

// The automated test runner never loads the real Gmail settings.
if (!process.env.NODE_TEST_CONTEXT) dotenv.config({ path: path.resolve(__dirname, "../../private/mail.env"), quiet: true });

/** Reserved example/test domains (RFC 2606) are never emailed for real; tests use them for synthetic students. */
const reserved = /@(?:[^@]*\.)?(?:example\.(?:com|net|org)|[^@]+\.(?:test|example|invalid|localhost))$/i;
const deliverable = (to: string) => !reserved.test(to) || Boolean(process.env.SMTP_HOST && process.env.MAIL_ALLOW_TEST_DOMAINS === "1");

interface StoredEmail {
  _id: string; // studentId
  to: string;
  reportKey: string;
  status: "sending" | "sent" | "failed" | "no_email" | "not_configured";
  updatedAt: number;
  sentAt?: number;
  error?: string;
  sends: number;
}
const emails = () => mongoose.connection.db!.collection<StoredEmail>("resultEmails");

const user = () => (process.env.GMAIL_USER ?? "").trim();
const pass = () => (process.env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, "");
export const mailConfigured = () => Boolean(process.env.SMTP_HOST || (user() && pass()));

let cached: ReturnType<typeof nodemailer.createTransport> | null = null;
function transport() {
  if (cached) return cached;
  cached = process.env.SMTP_HOST
    ? nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 587), secure: false,
      ...(user() ? { auth: { user: user(), pass: pass() } } : {}), tls: { rejectUnauthorized: false } })
    : nodemailer.createTransport({ service: "gmail", auth: { user: user(), pass: pass() } });
  return cached;
}

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Row = { id: string; name: string; score: string | null };
/** Three highest and three lowest scored parameters, from the scores the student sees. */
function highlights(rows: Row[]) {
  const scored = rows.filter(r => r.score !== null).sort((a, b) => Number(b.score) - Number(a.score));
  const top = scored.slice(0, 3);
  const low = scored.slice(-3).reverse().filter(r => !top.includes(r));
  return { top, low };
}
/** Personality Development Course notice, shown when Overall personality is below 7.00. */
export interface CourseNotice { required: boolean; focusAreas: string[] }

/** Score table: number (matching the chart), competency and score out of 10. */
function scoreTable(rows: Row[]) {
  return rows.map(r => `<tr>
<td width="10%" style="padding:5px 8px 5px 0;font-size:14px;color:#555;border-bottom:1px solid #eeeeee">${escape(r.id.replace("P", ""))}</td>
<td style="padding:5px 0;font-size:14px;border-bottom:1px solid #eeeeee">${escape(r.name)}</td>
<td width="18%" style="padding:5px 0 5px 8px;font-size:14px;text-align:right;white-space:nowrap;border-bottom:1px solid #eeeeee"><strong>${escape(r.score!)}</strong> / 10</td>
</tr>`).join("");
}

export function message(name: string, all: Row[], course: CourseNotice = { required: false, focusAreas: [] }, chart?: string, updated = false) {
  // Only scored competencies are listed.
  const rows = all.filter(r => r.score !== null);
  const { top, low } = highlights(rows);
  const list = (items: Row[]) => items.map(r => `${r.name} (${r.score})`).join(", ");
  const htmlList = (items: Row[]) => items.map(r => `<li>${escape(r.name)} &mdash; ${escape(r.score!)} / 10</li>`).join("");
  const focus = course.focusAreas.length ? ` The course will focus on: ${course.focusAreas.join(", ")}.` : "";
  const courseText = "Personality Development Course: your Overall personality score is below 7, so you are required to complete our Personality Development Course. We will contact you with the details." + focus;
  const text = [
    `Dear ${name},`, "",
    updated
      ? "Your Stage 3 marks have been reviewed and changed, so your results have been updated. Your updated competency scores (out of 10) are:"
      : "Your BeyondSure educational assessment has been evaluated. Your competency scores (out of 10) are:", "",
    ...rows.map(r => `${r.name}: ${r.score} / 10`), "",
    ...(top.length ? [`Your strongest areas: ${list(top)}.`] : []),
    ...(low.length ? [`Areas to develop: ${list(low)}.`] : []), "",
    ...(course.required ? [courseText, ""] : []),
    "These scores describe how your answers matched each competency. They are not an admission or employment decision.", "",
    "BeyondSure Assessments",
  ].join("\n");
  const html = `<div style="font-family:'Times New Roman',Times,serif;color:#111;max-width:620px;margin:0 auto">
<h2 style="color:#1e6b3a;margin:0 0 12px">${updated ? "Your marks have changed" : "Your assessment results"}</h2>
<p>Dear ${escape(name)},</p>
<p>${updated
    ? "Your Stage 3 marks have been reviewed and changed, so your results have been updated. This email replaces the results we sent you earlier. Your updated competency scores are shown below, each out of 10."
    : "Your BeyondSure educational assessment has been evaluated. Your competency scores are shown below, each out of 10."}</p>
${course.required ? `<div style="border:1px solid #d9a441;background:#fdf6e7;border-radius:6px;padding:12px 14px;margin:14px 0">
<strong>Personality Development Course</strong><br>
Your Overall personality score is below 7, so you are required to complete our Personality Development Course. We will contact you with the details.${course.focusAreas.length ? `<br>The course will focus on: ${escape(course.focusAreas.join(", "))}.` : ""}
</div>` : ""}
${chart ? `<div style="text-align:center;margin:10px 0"><img src="cid:${chart}" width="460" alt="Radar chart of your 20 competency scores" style="width:100%;max-width:460px;height:auto;border:0"></div>
<p style="color:#666;font-size:13px;text-align:center;margin:0 0 8px">Each number on the chart matches a competency in the table below.</p>` : ""}
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="width:100%;border-collapse:collapse;margin-top:6px">${scoreTable(rows)}</table>
${top.length ? `<h3 style="margin:22px 0 6px">Your strongest areas</h3><ul style="margin:0;padding-left:20px">${htmlList(top)}</ul>` : ""}
${low.length ? `<h3 style="margin:16px 0 6px">Areas to develop</h3><ul style="margin:0;padding-left:20px">${htmlList(low)}</ul>` : ""}
<p style="color:#666;font-size:13px">These scores describe how your answers matched each competency. They are not an admission or employment decision.</p>
<p>BeyondSure Assessments</p></div>`;
  return { text, html };
}

/**
 * Emails the student's results if their report is ready and this version of it has not been emailed yet.
 * `force` resends even when this version was already sent (the admin Resend button).
 */
export async function sendResultsEmail(studentId: string, force = false, marksChanged = false): Promise<ResultEmailStatus> {
  if (!scoringConfig()) return { status: "not_ready" };
  const state = await refreshFinalReport(studentId);
  if (!state.report) return { status: "not_ready" };
  const report = state.report;
  const rows: Row[] = [...report.parameters, report.overallPersonality]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(p => ({ id: p.id, name: p.name, score: p.score?.display ?? null }));
  // Keyed on what the student sees: re-saving identical marks does not email again; changed scores do.
  const reportKey = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  const student = await Student.findById(studentId, "fullName registration.email").lean();
  const to = (student?.registration?.email ?? "").trim();
  const now = Date.now();
  if (!to) {
    await emails().updateOne({ _id: studentId }, { $set: { to: "", reportKey, status: "no_email", updatedAt: now }, $setOnInsert: { sends: 0 } }, { upsert: true });
    return statusOf(await emails().findOne({ _id: studentId }));
  }
  if (!deliverable(to)) {
    await emails().updateOne({ _id: studentId }, { $set: { to, reportKey, status: "failed", error: "Test address: not sent", updatedAt: now }, $setOnInsert: { sends: 0 } }, { upsert: true });
    return statusOf(await emails().findOne({ _id: studentId }));
  }
  if (!mailConfigured()) {
    await emails().updateOne({ _id: studentId }, { $set: { to, reportKey, status: "not_configured", updatedAt: now }, $setOnInsert: { sends: 0 } }, { upsert: true });
    return statusOf(await emails().findOne({ _id: studentId }));
  }
  // An earlier version of the results was already emailed: this one says the marks have changed.
  const before = await emails().findOne({ _id: studentId });
  const updated = (marksChanged || (before?.reportKey !== reportKey)) && (before?.sends ?? 0) > 0;
  // Claim the send so two triggers at once cannot email the student twice.
  const claimable = force
    ? { _id: studentId, status: { $ne: "sending" as const } }
    : { _id: studentId, status: { $ne: "sending" as const }, $or: [{ reportKey: { $ne: reportKey } }, { status: { $ne: "sent" as const } }] };
  try {
    const claimed = await emails().findOneAndUpdate(claimable,
      { $set: { to, reportKey, status: "sending", updatedAt: now }, $unset: { error: "" }, $setOnInsert: { sends: 0 } },
      { upsert: true, returnDocument: "after" });
    if (!claimed) return statusOf(await emails().findOne({ _id: studentId }));
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return statusOf(await emails().findOne({ _id: studentId })); // already claimed or sent
    throw error;
  }
  const pdc = report.personalityDevelopmentCourse;
  const chartId = "radar@beyondsure";
  let png: Buffer | null = null;
  try { png = radarPng(rows); } catch (error) { console.error("Radar chart image failed", error); }
  const { text, html } = message(student?.fullName ?? "Student", rows, { required: pdc.recommended === true, focusAreas: pdc.recommended ? [...new Set(pdc.focusAreas.map(f => f.replace(/\s*\(.*\)\s*$/, "")))] : [] }, png ? chartId : undefined, updated);
  try {
    await transport().sendMail({
      from: { name: process.env.MAIL_FROM_NAME?.trim() || "BeyondSure Assessments", address: user() || "no-reply@localhost" },
      to, subject: updated ? "Your BeyondSure marks have changed" : "Your BeyondSure assessment results", text, html,
      attachments: png ? [{ filename: "competency-radar.png", content: png, cid: chartId, contentType: "image/png" }] : [],
    });
    await emails().updateOne({ _id: studentId }, { $set: { status: "sent", sentAt: Date.now(), updatedAt: Date.now() }, $inc: { sends: 1 } });
  } catch (error) {
    const reason = (error as { response?: string; message?: string }).response ?? (error as Error).message ?? "Unknown error";
    console.error("Results email failed", reason);
    await emails().updateOne({ _id: studentId }, { $set: { status: "failed", error: String(reason).slice(0, 300), updatedAt: Date.now() } });
  }
  return statusOf(await emails().findOne({ _id: studentId }));
}

/** Fire-and-forget trigger used after Stage 3 evaluation and Stage 4 submission. */
export function notifyResults(studentId: string, marksChanged = false) {
  // A manual change of marks always emails the student again (if their results were already sent).
  void sendResultsEmail(studentId, marksChanged, marksChanged).catch(error => console.error("Results email trigger failed", error));
}

function statusOf(doc: StoredEmail | null): ResultEmailStatus {
  if (!doc) return { status: "not_ready" };
  return { status: doc.status, to: doc.to || undefined, sentAt: doc.sentAt, error: doc.error, sends: doc.sends };
}
export async function resultEmailStatus(studentId: string): Promise<ResultEmailStatus> {
  const doc = await emails().findOne({ _id: studentId });
  if (!doc) return { status: mailConfigured() ? "not_ready" : "not_configured" };
  return statusOf(doc);
}
export async function deleteResultEmail(studentId: string) {
  await emails().deleteOne({ _id: studentId });
}
