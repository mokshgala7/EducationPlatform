// Stage order (no skipping, no going back), Stage 3 answer formatting and the admin question editor.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const m = require("mongoose");

test("Stage 3 answer formatting keeps only basic tags", () => {
  const { sanitizeAnswerHtml, textToAnswerHtml, minimumWords } = require("../shared/dist");
  assert.equal(minimumWords, 75);
  assert.equal(sanitizeAnswerHtml('<b onclick="x()">Bold</b> <i>it</i> <u>u</u><ul><li class="a">one</li></ul>'),
    "<b>Bold</b> <i>it</i> <u>u</u><ul><li>one</li></ul>");
  assert.equal(sanitizeAnswerHtml('<script>alert(1)</script><img src=x onerror=alert(1)>'), "alert(1)");
  assert.equal(sanitizeAnswerHtml("a < b & c > d <a href='javascript:x'>link</a>"), "a &lt; b &amp; c &gt; d link");
  assert.equal(sanitizeAnswerHtml("<div>line<br/>two</div><!-- note -->"), "<div>line<br>two</div>");
  assert.equal(textToAnswerHtml("1 < 2\nnext"), "1 &lt; 2<br>next");
});

const needed = ["backend/private/bank.json", "backend/private/stage3.json", "backend/private/stage4-bank-r3.json",
  "backend/private/scoring/bfsi-scoring-config-r3.json"];
const skip = !process.env.TEST_MONGODB_URI || !needed.every((f) => fs.existsSync(f));

test("Stage order is enforced and administrators can edit questions", { skip }, async (t) => {
  const { fixtures } = require("./fixtures.cjs");
  const store = require("../backend/dist/assessment/store");
  const { Student } = require("../backend/dist/student");
  const { createApp } = require("../backend/dist/app");
  const { configure } = require("../backend/dist/eligibility");
  const { seedStage3, cases } = require("../backend/dist/stage3/bank");
  const s3 = require("../backend/dist/stage3/store");
  const s4 = require("../backend/dist/stage4/store");
  const { stage4Bank } = require("../backend/dist/stage4/bank");
  const { initReports } = require("../backend/dist/scoring/report");
  const codesStore = require("../backend/dist/access/codes");
  const auth = require("../backend/dist/admin/auth");

  const dbName = "bfsi_order_test_" + randomUUID().replaceAll("-", "");
  process.env.ASSESSMENT_COHORT = "unit-" + dbName;
  const serviceKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = serviceKey;
  delete process.env.PROTOTYPE_DIRECT_STAGE_ACCESS;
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
  await auth.initAdminAuth();
  const server = await new Promise((resolve) => {
    const s = createApp(configure(), []).listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
  const { send, stage1, stage2, stage3, stage4 } = fixtures(api, serviceKey);
  const progress = async (key) => (await send(key, "/progress")).stage;

  // ---------------------------------------------------------------- Stage order
  assert.equal(await progress(randomUUID()), 1, "not registered: Stage 1");
  const student = await stage1("Order Student");
  assert.equal(await progress(student.key), 2);
  assert.equal((await send(student.key, "/stage3/session")).http, 403, "Stage 3 is closed before Stage 2");
  assert.equal((await send(student.key, "/stage4/session")).http, 403, "Stage 4 is closed before Stage 3");
  await stage2(student.key, "A", true);
  assert.equal(await progress(student.key), 3);
  assert.equal((await send(student.key, "/stage4/session")).http, 403, "Stage 4 is still closed");
  await stage3(student.key, "B");
  assert.equal(await progress(student.key), 4);
  await stage4(student, true);
  assert.equal(await progress(student.key), "done");

  // ---------------------------------------------------------------- Question editor
  const created = await auth.createAdmin({ email: "editor@example.test", name: "Editor", role: "admin" }, "test");
  const call = async (path, body, token) => {
    const r = await fetch(api + path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body) });
    return { ...(await r.json()), http: r.status };
  };
  const list = async (stage, token) => {
    const r = await fetch(api + "/admin/questions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify({ stage }) });
    return Object.assign(await r.json(), { http: r.status });
  };
  let token = (await call("/admin/auth/login", { email: "editor@example.test", password: created.password })).token;
  assert.equal((await call("/admin/auth/password", { current: created.password, next: "Editor-pass-2026" }, token)).http, 200);

  const stage2List = await list(2, token);
  assert.equal(stage2List.length, 150);
  const mcq = stage2List.find((q) => q.correct?.choices && q.options.length === 4);
  const other = mcq.correct.choices.find((c) => c !== mcq.correct.value);
  assert.equal(mcq.correct.locked, true, "multiple-choice keys are read-only");
  assert.equal((await call("/admin/questions/save", {
    stage: 2, id: mcq.id, fields: { stem: "x", explanation: "" }, correct: other,
  }, token)).http, 422, "the multiple-choice key cannot be changed: scoring uses the configuration's rating");
  const saved = await call("/admin/questions/save", {
    stage: 2, id: mcq.id, fields: { stem: "Edited stem for testing", explanation: "Edited explanation" },
    options: { [other]: "Edited option text" }, correct: mcq.correct.value,
  }, token);
  assert.equal(saved.http, 200);
  assert.equal(saved.fields[0].value, "Edited stem for testing");
  assert.ok(saved.edited?.by === "editor@example.test");
  const stored = await store.questions().findOne({ id: mcq.id, version: require("../backend/dist/assessment/domain").bankVersion });
  assert.equal(stored.stem, "Edited stem for testing");
  assert.equal(stored.correct, mcq.correct.value);
  assert.equal(stored.options[other], "Edited option text");
  assert.equal((await call("/admin/questions/save", { stage: 2, id: mcq.id, fields: { stem: "x", explanation: "" }, options: { Z: "new" } }, token)).http, 422,
    "options cannot be added");
  const typed = stage2List.find((q) => q.correct && !q.correct.choices);
  assert.equal(typed.correct.locked, undefined, "typed answers stay editable");
  await store.seed(); // a restart keeps the edit instead of refusing to start

  const stage3List = await list(3, token);
  assert.equal(stage3List.length, 9);
  const c = stage3List[0];
  const fields = Object.fromEntries(c.fields.map((f) => [f.key, f.value]));
  assert.equal((await call("/admin/questions/save", { stage: 3, id: c.id, fields: { ...fields, question: "Edited case question" } }, token)).http, 200);
  assert.equal((await cases().findOne({ id: c.id })).question, "Edited case question");
  // Marking references, including each answer approach's description, are editable; approach ceilings are not.
  const approachField = c.fields.find((f) => f.key === "approach.1");
  assert.ok(approachField && /scores up to \d+ of \d+ marks/.test(approachField.label), "approach descriptions are listed");
  const before = await cases().findOne({ id: c.id });
  assert.equal((await call("/admin/questions/save", { stage: 3, id: c.id,
    fields: { ...fields, model: "Edited model answer", "approach.1": "Edited approach description" } }, token)).http, 200);
  const after = await cases().findOne({ id: c.id });
  assert.equal(after.model, "Edited model answer");
  assert.equal(after.alternatives[1].approach, "Edited approach description");
  assert.deepEqual(after.alternatives.map((x) => x.maximum), before.alternatives.map((x) => x.maximum), "ceilings unchanged");
  assert.equal((await call("/admin/questions/save", { stage: 3, id: c.id, fields: { ...fields, "approach.1": " " } }, token)).http, 422);
  assert.equal((await call("/admin/questions/save", { stage: 3, id: c.id, fields: { ...fields, "approach.9": "x" } }, token)).http, 422);
  await seedStage3();

  const stage4List = await list(4, token);
  assert.equal(stage4List.length, 93);
  const sjt = stage4List.find((q) => q.id === "S1");
  assert.equal((await call("/admin/questions/save", { stage: 4, id: "S1", fields: { text: "Edited scenario" },
    options: { [sjt.options[0].id]: "Edited SJT option" } }, token)).http, 200);
  const fresh = stage4Bank().sections.flat().find((q) => q.id === "S1");
  assert.equal(fresh.text, "Edited scenario", "new attempts use the edited wording");
  assert.equal(fresh.options.find((o) => o.id === sjt.options[0].id).text, "Edited SJT option");
  assert.equal((await call("/admin/questions/save", { stage: 4, id: "A01", fields: { text: "t" }, options: { 1: "x" } }, token)).http, 422,
    "the agreement scale is not edited per question");

  const audit = await call("/admin/audit", {}, token);
  assert.ok(Object.values(audit).filter((e) => e?.action === "question.edited").length >= 3, "edits are in the Activity Logs");

  // Evaluators cannot edit questions.
  const evaluator = await auth.createAdmin({ email: "marker@example.test", name: "Marker", role: "evaluator" }, "test");
  let marker = (await call("/admin/auth/login", { email: "marker@example.test", password: evaluator.password })).token;
  await call("/admin/auth/password", { current: evaluator.password, next: "Marker-pass-2026" }, marker);
  assert.equal((await list(2, marker)).http, 403);
});
