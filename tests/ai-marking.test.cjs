// Automatic Stage 3 marking with a fake Claude server (no real API calls): queueing after submission, the request
// content (edited marking reference, tiers, level descriptions, fenced answer, no personal data), validation of the
// reply, backend-only scoring, the final report after Stage 4, failure and administrator retry.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const m = require("mongoose");

const needed = ["backend/private/bank.json", "backend/private/stage3.json", "backend/private/stage4-bank-r3.json",
  "backend/private/scoring/bfsi-scoring-config-r3.json"];
const skip = !process.env.TEST_MONGODB_URI || !needed.every((f) => fs.existsSync(f));

test("Stage 3 is marked automatically by AI; the backend computes the marks", { skip }, async (t) => {
  // Fake Claude (Anthropic Messages API): records each request and answers with whatever `next()` returns.
  const requests = [];
  const ok = (approach, levels, reasons = ["j1", "j2", "j3", "j4", "j5"], summary = "Good answer.") =>
    ({ status: 200, reply: { approach, approachReason: "Matches the model approach.", criteria: levels.map((level, i) => ({ level, reason: reasons[i] })), summary } });
  let next = () => ok(0, [4, 3, 3, 2, 1]);
  const claude = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push({ url: req.url, key: req.headers["x-api-key"] ?? req.headers.authorization?.replace(/^Bearer /, ""), beta: req.headers["anthropic-beta"], body: JSON.parse(body) });
      const { status, reply, raw, headers } = next(requests.length);
      res.writeHead(status, { "Content-Type": "application/json", ...(headers ?? {}) });
      res.end(JSON.stringify(status === 200
        ? { id: "msg_test", type: "message", role: "assistant", model: "claude-test-model", stop_reason: "end_turn", stop_sequence: null,
            content: [{ type: "text", text: raw ?? JSON.stringify(reply) }],
            usage: { input_tokens: 40, output_tokens: 120, cache_creation_input_tokens: 0, cache_read_input_tokens: 900 } }
        : { type: "error", error: { type: status === 429 ? "rate_limit_error" : "invalid_request_error", message: "fake failure" } }));
    });
  });
  await new Promise((r) => claude.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((r) => claude.close(r)));
  process.env.ANTHROPIC_API_KEY = "test-key-not-real";
  process.env.CLAUDE_API_BASE = "http://127.0.0.1:" + claude.address().port;
  process.env.CLAUDE_MODEL = "claude-test-model";
  process.env.CLAUDE_RPM = "6000"; // no pacing delay in tests
  t.after(() => { delete process.env.ANTHROPIC_API_KEY; delete process.env.CLAUDE_API_BASE; delete process.env.CLAUDE_MODEL; delete process.env.CLAUDE_RPM; });

  const { fixtures } = require("./fixtures.cjs");
  const store = require("../backend/dist/assessment/store");
  const { Student } = require("../backend/dist/student");
  const { createApp } = require("../backend/dist/app");
  const { configure } = require("../backend/dist/eligibility");
  const { seedStage3, cases } = require("../backend/dist/stage3/bank");
  const s3 = require("../backend/dist/stage3/store");
  const s4 = require("../backend/dist/stage4/store");
  const ai = require("../backend/dist/stage3/ai");
  const { initReports, finalReports } = require("../backend/dist/scoring/report");

  const dbName = "bfsi_ai_test_" + randomUUID().replaceAll("-", "");
  process.env.ASSESSMENT_COHORT = "unit-" + dbName;
  const adminKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = adminKey;
  delete process.env.STAGE4_INTERNAL_ACCESS_KEY;
  await m.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 3000 });
  t.after(async () => { await m.connection.dropDatabase(); await m.disconnect(); });
  await Student.init();
  await store.seed();
  await s3.initStage3();
  await seedStage3();
  await s4.initStage4();
  await initReports();
  const server = await new Promise((resolve) => { const s = createApp(configure(), []).listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
  const { admin, send, stage1, stage2, stage3, stage4 } = fixtures(api, adminKey);
  const settled = async (id) => {
    for (let i = 0; i < 100; i++) {
      const a = await s3.written().findOne({ _id: id });
      if (a.evaluation?.status === "evaluated" || a.ai?.status === "failed") return a;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error("AI marking did not finish");
  };

  // The edited marking reference is what Claude receives.
  await cases().updateMany({}, { $set: { model: "EDITED MODEL ANSWER FROM ADMIN" } });

  // ---- student 1: submit Stage 3; it is marked in the background with no administrator action
  const one = await stage1("Fictional Student Unique Name");
  await stage2(one.key, "A", true);
  const id1 = await stage3(one.key, "B");
  const a1 = await settled(id1);
  assert.equal(a1.evaluation.status, "evaluated");
  assert.equal(requests.length, 3, "one request per answered case");
  const q = requests[0];
  assert.equal(q.key, "test-key-not-real");
  assert.equal(q.url, "/v1/messages");
  assert.equal(q.body.model, "claude-test-model");
  assert.equal(q.body.output_config.effort, "medium");
  assert.equal(q.body.output_config.format.type, "json_schema");
  assert.equal(q.body.fallbacks, "default");
  assert.match(q.beta, /server-side-fallback-2026-07-01/);
  assert.equal(q.body.temperature, undefined, "no sampling settings (rejected by current models)");
  const system = q.body.system[0];
  assert.match(system.text, /BeyondSure Stage 3 evaluator/);
  assert.match(system.text, /LEVEL DESCRIPTIONS/, "level descriptions for the radio buttons");
  assert.match(system.text, /APPROACH TIERS\nT1: /);
  assert.deepEqual(system.cache_control, { type: "ephemeral" }, "instructions and rubric are cached");
  const [reference, answer] = q.body.messages[0].content;
  assert.deepEqual(reference.cache_control, { type: "ephemeral" }, "case reference is cached");
  assert.match(reference.text, /EDITED MODEL ANSWER FROM ADMIN/, "uses the reference edited in the admin portal");
  assert.match(reference.text, /"tier":"T1"/, "approaches carry their tier");
  assert.match(answer.text, /<<<STUDENT_ANSWER\nA structured answer for B\d\nSTUDENT_ANSWER>>>/);
  assert.equal(answer.cache_control, undefined, "the answer itself is never cached");
  assert.equal(new Set(requests.map((r) => r.body.system[0].text)).size, 1, "identical system block on every request");
  const student = await Student.findById(one.studentId).lean();
  for (const r of requests) {
    const all = JSON.stringify(r.body);
    assert.ok(!all.includes(student.fullName) && !all.includes(student.email) && !all.includes(one.studentId), "no personal data sent");
  }
  // Claude chose; the backend scored: approach 0 (T1, 100% ceiling) and levels 4/3/3/2/1 on every case.
  const line = a1.evaluation.lines.find((l) => l.levels);
  assert.deepEqual(line.levels, [4, 3, 3, 2, 1]);
  assert.equal(line.approachIndex, 0);
  assert.equal(line.criteria[0].reason, "j1");
  assert.match(a1.evaluation.evaluator, /^AI marker \(claude-test-model\)$/);
  assert.deepEqual(a1.ai.usage, { input: 120, cacheWrite: 0, cacheRead: 2700, output: 360 }, "token use is recorded");
  assert.equal(a1.ai.status, "done");
  assert.equal(a1.ai.cases.length, 3);
  assert.match(a1.ai.cases[0].referenceHash, /^[0-9a-f]{16}$/);
  const marksFor = (lines) => lines.reduce((s, l) => s + (l.marks ?? 0), 0);
  assert.ok(marksFor(a1.evaluation.lines) > 0 && marksFor(a1.evaluation.lines) < 1500);
  // An administrator changes the AI's marks (a reason is required); the change is recorded and re-scored.
  const lines1 = a1.evaluation.lines.filter((l) => l.levels).map((l) => ({ questionId: l.questionId, approachIndex: 1, levels: [2, 2, 2, 2, 2] }));
  assert.equal((await admin("/stage3/" + id1 + "/evaluate", { evaluator: "Ops", lines: lines1 })).http, 422, "reason required");
  const changed = await admin("/stage3/" + id1 + "/evaluate", { evaluator: "Ops", reason: "Moderation", lines: lines1 });
  assert.equal(changed.evaluatedBy, "Ops");
  assert.equal(changed.history.at(-1).action, "revised");
  assert.ok(changed.cases.filter((c) => c.saved?.levels.length).every((c) => c.saved.levels.join() === "2,2,2,2,2"));
  // The changed-marks email says so.
  const { message } = require("../backend/dist/mail/results");
  const rows = [{ id: "P01", name: "Reasoning ability", score: "7.50" }];
  assert.match(message("A", rows, undefined, undefined, true).html, /Your marks have changed/);
  assert.match(message("A", rows, undefined, undefined, true).text, /reviewed and changed/);
  assert.doesNotMatch(message("A", rows).html, /changed/);
  // No report until Stage 4 is done; then it is generated straight away.
  assert.equal(await finalReports().countDocuments({ studentId: one.studentId }), 0);
  await stage4(one, true);
  assert.equal(await finalReports().countDocuments({ studentId: one.studentId }), 1);

  // ---- student 2: an unlisted approach is never accepted; the case is asked again
  requests.length = 0;
  next = (n) => n === 1 ? ok(99, [1, 1, 1, 1, 1]) : ok(1, [2, 2, 2, 2, 2], ["a", "b", "c", "d", "e"]);
  const two = await stage1("Fictional Student Two");
  await stage2(two.key, "B", false);
  const id2 = await stage3(two.key, "C");
  const a2 = await settled(id2);
  assert.equal(a2.evaluation.status, "evaluated");
  assert.ok(a2.evaluation.lines.filter((l) => l.levels).every((l) => l.approachIndex === 1 && l.levels.join() === "2,2,2,2,2"));
  assert.equal(requests.length, 4, "the invalid reply was asked again once");

  // ---- student 3: Claude rejects the request (HTTP 400): marked as failed, no marks; an administrator retries
  requests.length = 0;
  next = () => ({ status: 400 });
  const three = await stage1("Fictional Student Three");
  await stage2(three.key, "C", false);
  const id3 = await stage3(three.key, "A");
  const a3 = await settled(id3);
  assert.equal(a3.ai.status, "failed");
  // After Stage 4 the student is told the team will get back to them.
  await stage4(three, false);
  assert.equal((await send(three.key, "/results")).marking, "delayed");
  assert.equal(a3.evaluation.status, "pending");
  assert.match(a3.ai.error, /rejected the request/);
  const queued = (await admin("/stage3/queue")).find((x) => x.attemptId === id3);
  assert.equal(queued.ai.status, "failed");
  next = () => ok(0, [3, 3, 3, 3, 3], ["a", "b", "c", "d", "e"]);
  const view = await admin("/stage3/" + id3 + "/ai-retry");
  assert.equal(view.attemptId, id3);
  const a3b = await settled(id3);
  assert.equal(a3b.evaluation.status, "evaluated");
  const shown = await admin("/stage3/" + id3);
  assert.equal(shown.ai.status, "done");
  assert.deepEqual(shown.cases.find((c) => c.saved?.levels.length).saved.justifications, ["a", "b", "c", "d", "e"]);
  assert.equal((await admin("/stage3/" + id3 + "/ai-retry")).http, 409, "already marked");

  // Rate limited (HTTP 429): the marker waits as Claude asks (retry-after 5 s) and asks again, without failing.
  let calls = 0;
  next = () => (++calls === 1 ? { status: 429, headers: { "retry-after": "5" } } : ok(0, [1, 2, 3, 4, 0], ["a", "b", "c", "d", "e"]));
  const started = Date.now();
  const limited = await ai.markCase(await cases().findOne({ id: "A1" }), "An answer.");
  assert.deepEqual(limited.reply.criteria.map((c) => c.level), [1, 2, 3, 4, 0]);
  assert.equal(calls, 2);
  assert.ok(Date.now() - started >= 4900, "waited for the retry delay");
  // A reply that is not the required JSON is asked again, never accepted.
  calls = 0;
  next = () => (++calls === 1 ? { status: 200, raw: "not json" } : ok(2, [0, 0, 1, 1, 0]));
  assert.equal((await ai.markCase(await cases().findOne({ id: "A1" }), "An answer.")).reply.approach, 2);
  assert.equal(calls, 2);

  // Without a key, nothing is sent and attempts wait.
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(ai.aiEnabled(), false);
  process.env.ANTHROPIC_API_KEY = "test-key-not-real";
});
