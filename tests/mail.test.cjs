// Results email: sent once automatically after Stage 3 evaluation, only the 20 parameter scores, admin resend
// and status. Uses a fake local SMTP server; the real Gmail settings are never loaded under the test runner.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const m = require("mongoose");

const needed = ["backend/private/bank.json", "backend/private/stage3.json", "backend/private/stage4-bank-r3.json",
  "backend/private/scoring/bfsi-scoring-config-r3.json"];
const skip = !process.env.TEST_MONGODB_URI || !needed.every((f) => fs.existsSync(f));

/** A minimal SMTP server that records every message it receives. */
function fakeSmtp() {
  const messages = [];
  const server = net.createServer((socket) => {
    let data = null;
    const mail = { rcpt: [], body: "" };
    socket.write("220 fake ESMTP\r\n");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      if (data !== null) {
        const end = buffer.indexOf("\r\n.\r\n");
        if (end === -1) return;
        mail.body = buffer.slice(0, end);
        buffer = buffer.slice(end + 5);
        data = null;
        messages.push({ ...mail });
        mail.rcpt = [];
        socket.write("250 queued\r\n");
      }
      let line;
      while (data === null && (line = buffer.indexOf("\r\n")) !== -1) {
        const cmd = buffer.slice(0, line);
        buffer = buffer.slice(line + 2);
        const verb = cmd.slice(0, 4).toUpperCase();
        if (verb === "EHLO" || verb === "HELO") socket.write("250-fake\r\n250 8BITMIME\r\n");
        else if (verb === "MAIL") socket.write("250 ok\r\n");
        else if (verb === "RCPT") { mail.rcpt.push(cmd.match(/<([^>]+)>/)[1]); socket.write("250 ok\r\n"); }
        else if (verb === "DATA") { data = ""; socket.write("354 go\r\n"); }
        else if (verb === "QUIT") { socket.end("221 bye\r\n"); }
        else socket.write("250 ok\r\n");
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, messages, port: server.address().port })));
}
const waitFor = async (check, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await new Promise((r) => setTimeout(r, 50)); }
  throw new Error("Timed out waiting for the email");
};
const decode = (body) => body.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

test("Results are emailed once after Stage 3 evaluation, with parameter scores only", { skip }, async (t) => {
  const smtp = await fakeSmtp();
  t.after(() => new Promise((r) => smtp.server.close(r)));
  Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.port), MAIL_ALLOW_TEST_DOMAINS: "1", GMAIL_USER: "", GMAIL_APP_PASSWORD: "" });
  t.after(() => { for (const k of ["SMTP_HOST", "SMTP_PORT", "MAIL_ALLOW_TEST_DOMAINS"]) delete process.env[k]; });

  const { fixtures } = require("./fixtures.cjs");
  const store = require("../backend/dist/assessment/store");
  const { Student } = require("../backend/dist/student");
  const { createApp } = require("../backend/dist/app");
  const { configure } = require("../backend/dist/eligibility");
  const { seedStage3 } = require("../backend/dist/stage3/bank");
  const s3 = require("../backend/dist/stage3/store");
  const s4 = require("../backend/dist/stage4/store");
  const { initReports } = require("../backend/dist/scoring/report");
  const codesStore = require("../backend/dist/access/codes");

  const dbName = "bfsi_mail_test_" + randomUUID().replaceAll("-", "");
  process.env.ASSESSMENT_COHORT = "unit-" + dbName;
  const adminKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = adminKey;
  delete process.env.TESTING_MODE;
  delete process.env.STAGE4_INTERNAL_ACCESS_KEY;
  await m.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 3000 });
  t.after(async () => { await m.connection.dropDatabase(); await m.disconnect(); });
  await Student.init();
  await store.seed();
  await s3.initStage3();
  await seedStage3();
  await s4.initStage4();
  await initReports();
  await codesStore.initAccessCodes();
  const server = await new Promise((resolve) => { const s = createApp(configure(), []).listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
  const { admin, stage1, stage2, stage3, stage4 } = fixtures(api, adminKey);

  const student = await stage1("Fictional Mail Student");
  const email = (await Student.findById(student.studentId).lean()).registration.email;
  await stage2(student.key, "A", true);
  const w = await stage3(student.key, "B");
  await stage4(student, true);
  // Nothing is sent before Stage 3 is evaluated.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(smtp.messages.length, 0);
  assert.equal((await admin("/candidates/" + student.studentId)).resultEmail.status, "not_ready");

  const view = await admin("/stage3/" + w);
  const lines = view.cases.map((c) => ({ questionId: c.id, approachIndex: c.approaches.find((a) => a.tier === "T1").index, levels: [3, 3, 3, 3, 3] }));
  await admin("/stage3/" + w + "/evaluate", { evaluator: "Mail evaluator", lines });
  await waitFor(() => smtp.messages.length === 1);
  const sent = smtp.messages[0];
  assert.deepEqual(sent.rcpt, [email]);
  const body = decode(sent.body);
  assert.match(body, /Subject: Your BeyondSure assessment results/);
  assert.match(body, /Fictional Mail Student/);
  const report = await admin("/reports/" + student.studentId);
  for (const p of [...report.parameters, report.overallPersonality].filter((x) => x.score)) assert.ok(body.includes(p.name), "email lists " + p.name);
  assert.equal(/evidence/i.test(body), false, "no evidence wording in the email");
  assert.match(body, /cid:radar@beyondsure/, "the radar chart image is placed in the email");
  assert.match(body, /Content-Type: image\/png/i, "the radar chart is attached as a PNG");
  assert.equal(body.includes("Personality Development Course"), report.personalityDevelopmentCourse.recommended === true);
  for (const hidden of ["Go-Getter", "Strategic Thinker", "Adaptive Learner", "Team Builder", "/ 50", "classification", "Must Want", "Eliminated", "quadrant"])
    assert.equal(body.toLowerCase().includes(hidden.toLowerCase()), false, "email must not include " + hidden);

  // Status is shown to the admin; the same report is not emailed twice automatically.
  await waitFor(() => true, 50);
  let detail = await admin("/candidates/" + student.studentId);
  assert.equal(detail.resultEmail.status, "sent");
  assert.equal(detail.resultEmail.to, email);
  await admin("/stage3/" + w + "/evaluate", { evaluator: "Mail evaluator", lines, reason: "Same marks, re-saved" });
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(smtp.messages.length, 1, "unchanged results are not emailed again");

  // A revision that changes the scores sends the updated results.
  await admin("/stage3/" + w + "/evaluate", { evaluator: "Mail evaluator", reason: "Revised", lines: lines.map((l) => ({ ...l, levels: [4, 4, 4, 4, 4] })) });
  await waitFor(() => smtp.messages.length === 2);
  assert.match(decode(smtp.messages[1].body), /Subject: Your BeyondSure marks have changed/);
  assert.match(decode(smtp.messages[1].body), /reviewed and changed/);

  // Admin resend.
  const resent = await admin("/candidates/" + student.studentId + "/email-results");
  assert.equal(resent.status, "sent");
  assert.equal(smtp.messages.length, 3);
  detail = await admin("/candidates/" + student.studentId);
  assert.equal(detail.resultEmail.sends, 3);
  assert.ok(detail.activity.some((a) => a.action === "results.emailed"));

  // A weaker candidate: if Overall personality is below 7 the email requires the course and the admin course list shows them.
  const weak = await stage1("Fictional Course Student");
  await stage2(weak.key, "A", false);
  const ww = await stage3(weak.key, "C");
  await stage4(weak, false);
  const wv = await admin("/stage3/" + ww);
  await admin("/stage3/" + ww + "/evaluate", { evaluator: "Mail evaluator",
    lines: wv.cases.map((c) => ({ questionId: c.id, approachIndex: c.approaches.find((a) => a.tier === "T1").index, levels: [1, 1, 1, 1, 1] })) });
  const before = smtp.messages.length;
  await waitFor(() => smtp.messages.length === before + 1);
  const weakReport = await admin("/reports/" + weak.studentId);
  const weakBody = decode(smtp.messages.at(-1).body);
  const required = weakReport.personalityDevelopmentCourse.recommended === true;
  assert.equal(weakBody.includes("Personality Development Course"), required);
  const course = await admin("/course");
  assert.equal(course.some((c) => c.studentId === weak.studentId), required);
  assert.equal(course.some((c) => c.studentId === student.studentId), report.personalityDevelopmentCourse.recommended === true);
  if (required) {
    assert.match(weakBody, /required to complete our Personality Development Course/);
    assert.equal(/component of overall personality/.test(weakBody), false, "internal notes are stripped");
    const updated = await admin("/course/" + weak.studentId + "/status", { status: "enrolled" });
    assert.equal(updated.find((c) => c.studentId === weak.studentId).status, "enrolled");
    assert.equal((await admin("/course/" + weak.studentId + "/status", { status: "bogus" })).http, 422);
  } else {
    assert.equal((await admin("/course/" + weak.studentId + "/status", { status: "enrolled" })).http, 409);
  }
  console.log("course required for weak candidate:", required);

  // A student whose report is not ready cannot be emailed.
  const other = await stage1("Fictional Pending Student");
  const pending = await admin("/candidates/" + other.studentId + "/email-results");
  assert.equal(pending.http, 409);
});
