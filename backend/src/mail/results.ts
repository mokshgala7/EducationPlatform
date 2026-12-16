/**
 * Results emails: once a student's final report exists (all four stages done and Stage 3 evaluated),
 * the student is emailed their 20 parameter scores, the same allow-list the student results page shows.
 * Category scores, the combined score, the classification and admin remarks are never included.
 *
 * Mail goes through a Gmail account using an app password, read from backend/private/mail.env
 * (git-ignored) or from the environment. Without those settings nothing is sent and the status says so.
 */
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
const siteUrl = () => (process.env.PUBLIC_SITE_URL ?? "https://education-platform-iota-inky.vercel.app").replace(/\/$/, "");

let cached: nodemailer.Transporter | null = null;
function transport() {
  if (cached) return cached;
  cached = process.env.SMTP_HOST
    ? nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 587), secure: false,
      ...(user() ? { auth: { user: user(), pass: pass() } } : {}), tls: { rejectUnauthorized: false } })
    : nodemailer.createTransport({ service: "gmail", auth: { user: user(), pass: pass() } });
  return cached;
}

const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

type Row = { id: string; name: string; score: string | null; limitedEvidence: boolean };
/** Three highest and three lowest scored parameters, from the scores the student sees. */
function highlights(rows: Row[]) {
  const scored = rows.filter(r => r.score !== null).sort((a, b) => Number(b.score) - Number(a.score));
  const top = scored.slice(0, 3);
  const low = scored.slice(-3).reverse().filter(r => !top.includes(r));
  return { top, low };
}
export function message(name: string, rows: Row[]) {
  const link = siteUrl() + "/results";
  const { top, low } = highlights(rows);
  const list = (items: Row[]) => items.map(r => `${r.name} (${r.score})`).join(", ");
  const htmlList = (items: Row[]) => items.map(r => `<li>${escape(r.name)} &mdash; ${escape(r.score!)} / 10</li>`).join("");
  const lines = rows.map(r => `${r.name}: ${r.score ?? "Not enough evidence"}${r.limitedEvidence && r.score ? " (limited evidence)" : ""}`);
  const text = [
    `Dear ${name},`, "",
    "Your BeyondSure educational assessment has been evaluated. Your competency scores (out of 10) are:", "",
    ...lines, "",
    ...(top.length ? [`Your strongest areas: ${list(top)}.`] : []),
    ...(low.length ? [`Areas to develop: ${list(low)}.`, ""] : [""]),
    `You can also view them on the results page: ${link} (open it on the device you used for the assessment).`, "",
    "These scores describe how your answers matched each competency. They are not an admission or employment decision.", "",
    "BeyondSure Assessments",
  ].join("\n");
  const cells = rows.map(r => `<tr><td style="padding:6px 10px;border-bottom:1px solid #e5e5e5">${escape(r.name)}</td>` +
    `<td style="padding:6px 10px;border-bottom:1px solid #e5e5e5;text-align:right;white-space:nowrap"><strong>${r.score ? escape(r.score) + " / 10" : "Not enough evidence"}</strong>` +
    `${r.limitedEvidence && r.score ? '<br><span style="color:#777;font-size:12px">limited evidence</span>' : ""}</td></tr>`).join("");
  const html = `<div style="font-family:'Times New Roman',Times,serif;color:#111;max-width:600px;margin:0 auto">
<h2 style="color:#1e6b3a;margin:0 0 12px">Your assessment results</h2>
<p>Dear ${escape(name)},</p>
<p>Your BeyondSure educational assessment has been evaluated. Your competency scores are below, each out of 10.</p>
<table style="border-collapse:collapse;width:100%;font-size:15px">${cells}</table>
${top.length ? `<h3 style="margin:20px 0 6px">Your strongest areas</h3><ul style="margin:0;padding-left:20px">${htmlList(top)}</ul>` : ""}
${low.length ? `<h3 style="margin:16px 0 6px">Areas to develop</h3><ul style="margin:0;padding-left:20px">${htmlList(low)}</ul>` : ""}
<p style="margin-top:18px">You can also view them on the <a href="${link}" style="color:#1e6b3a">results page</a>. Open it on the device you used for the assessment.</p>
<p style="color:#666;font-size:13px">These scores describe how your answers matched each competency. They are not an admission or employment decision.</p>
<p>BeyondSure Assessments</p></div>`;
  return { text, html };
}

/**
 * Emails the student's results if their report is ready and this version of it has not been emailed yet.
 * `force` resends even when this version was already sent (the admin Resend button).
 */
export async function sendResultsEmail(studentId: string, force = false): Promise<ResultEmailStatus> {
  if (!scoringConfig()) return { status: "not_ready" };
  const state = await refreshFinalReport(studentId);
  if (!state.report) return { status: "not_ready" };
  const report = state.report;
  const rows: Row[] = [...report.parameters, report.overallPersonality]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map(p => ({ id: p.id, name: p.name, score: p.score?.display ?? null, limitedEvidence: p.limitedEvidence }));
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
  const { text, html } = message(student?.fullName ?? "Student", rows);
  try {
    await transport().sendMail({
      from: { name: process.env.MAIL_FROM_NAME?.trim() || "BeyondSure Assessments", address: user() || "no-reply@localhost" },
      to, subject: "Your BeyondSure assessment results", text, html,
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
export function notifyResults(studentId: string) {
  void sendResultsEmail(studentId).catch(error => console.error("Results email trigger failed", error));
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
