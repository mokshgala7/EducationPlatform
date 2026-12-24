// Exam-integrity rules: one attempt per device, one Stage 2 question at a time, and a different set on retry.
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { existsSync } = require("node:fs");
const path = require("node:path");
const m = require("mongoose");
const uri = process.env.TEST_MONGODB_URI;
const hasBanks = ["bank-r4.json", "stage3.json", "stage4-bank-r3.json"].every((f) => existsSync(path.join(__dirname, "../backend/private", f)));

test("One attempt per device, one question at a time, and a different set on retry", { skip: !uri || !hasBanks }, async (t) => {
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
  const { initRetries } = require("../backend/dist/retries");

  const dbName = "bfsi_integrity_test_" + randomUUID().replaceAll("-", "");
  const before = { cohort: process.env.ASSESSMENT_COHORT, key: process.env.STAGE4_REVIEW_KEYS, testing: process.env.TESTING_MODE };
  process.env.ASSESSMENT_COHORT = "unit-" + dbName;
  const serviceKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = serviceKey;
  delete process.env.TESTING_MODE; // ordinary students: no testing aids
  delete process.env.STAGE4_INTERNAL_ACCESS_KEY;
  await m.connect(uri, { dbName, serverSelectionTimeoutMS: 3000 });
  t.after(async () => {
    for (const [name, value] of [["ASSESSMENT_COHORT", before.cohort], ["STAGE4_REVIEW_KEYS", before.key], ["TESTING_MODE", before.testing]])
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    await m.connection.dropDatabase();
    await m.disconnect();
  });
  await Student.init();
  await store.seed();
  await s3.initStage3();
  await seedStage3();
  await s4.initStage4();
  await initReports();
  await codesStore.initAccessCodes();
  await initRetries();
  const server = await new Promise((resolve) => {
    const s = createApp(configure(), []).listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
  const fx = fixtures(api, serviceKey);
  const { send, admin, code, stage1, stage2 } = fx;
  const elsewhere = () => ({ "Device-Token": randomUUID() }); // the same student key used from another device
  const refused = /already open on another device/;
  const full = (attempt) => attempt.questions.filter((q) => q.stem || q.options.length || q.visual || q.visualUrl);

  // ------------------------------------------------------------ Stage 2: one question at a time
  const one = await stage1("Integrity Candidate One");
  const started = await send(one.key, "/stage2/exam/start", "POST", { code: await code(2, "A") });
  assert.equal(started.http, 200);
  const path2 = "/stage2/exam/" + started.attempt.id;
  assert.equal(started.attempt.questions.length, 50, "every question has a numbered place");
  assert.deepEqual(full(started.attempt).map((q) => q.id), [started.attempt.questions[started.attempt.index].id], "only the current question is sent");
  assert.ok(started.attempt.questions[0].stem.length > 0);
  const moved = await send(one.key, path2, "PATCH", { action: "visit", index: 1, revision: started.attempt.revision });
  assert.equal(moved.attempt.index, 1);
  assert.deepEqual(full(moved.attempt).map((q) => q.id), ["q02"], "moving to a question delivers that question only");
  assert.notEqual(moved.attempt.questions[1].stem, started.attempt.questions[0].stem);
  const reloaded = await send(one.key, "/stage2/exam/session");
  assert.deepEqual(full(reloaded.attempt).map((q) => q.id), ["q02"], "a refresh also delivers only the current question");
  // Refreshing never changes the timer.
  assert.equal(reloaded.attempt.expiresAt, started.attempt.expiresAt, "a refresh keeps the same deadline");
  assert.equal(reloaded.attempt.startedAt, started.attempt.startedAt);
  assert.equal(reloaded.attempt.expiresAt - reloaded.attempt.startedAt, 30 * 60_000);
  // Saving is only possible for the current question.
  const stale = await send(one.key, path2, "PATCH", { action: "save", id: "q07", revision: moved.attempt.revision, response: { answer: "", eliminated: [], marked: true } });
  assert.equal(stale.http, 409);
  // Diagrams: only the current question's diagram can be fetched while the attempt runs.
  const doc = await store.attempts().findOne({ _id: started.attempt.id });
  const bank = await store.questions().find({ id: { $in: doc.order } }).toArray();
  const visualAt = doc.order.findIndex((id, i) => i > 1 && bank.find((q) => q.id === id).visual);
  const alias = "q" + String(visualAt + 1).padStart(2, "0");
  assert.equal((await fetch(`${api}/stage2/visual/${doc._id}/${alias}`)).status, 404, "another question's diagram is not served");
  await store.attempts().updateOne({ _id: doc._id }, { $set: { index: visualAt } });
  const shown = await fetch(`${api}/stage2/visual/${doc._id}/${alias}`);
  assert.equal(shown.status, 200, "the current question's diagram is served");
  assert.match(shown.headers.get("content-type"), /svg/);
  await store.attempts().updateOne({ _id: doc._id }, { $set: { index: 1 } });

  // ------------------------------------------------------------ Stage 2: one attempt per device
  for (const [label, request] of [
    ["open", () => send(one.key, "/stage2/exam/session", "GET", undefined, undefined, elsewhere())],
    ["resume", () => send(one.key, "/stage2/exam/start", "POST", {}, undefined, elsewhere())],
    ["move", () => send(one.key, path2, "PATCH", { action: "visit", index: 2, revision: moved.attempt.revision }, undefined, elsewhere())],
    ["save", () => send(one.key, path2, "PATCH", { action: "save", id: "q02", revision: moved.attempt.revision, response: { answer: "", eliminated: [], marked: true } }, undefined, elsewhere())],
    ["memory display", () => send(one.key, path2 + "/exposure", "GET", undefined, undefined, elsewhere())],
    ["submit", () => send(one.key, path2 + "/submit", "POST", undefined, undefined, elsewhere())],
    ["no device token", () => send(one.key, "/stage2/exam/session", "GET", undefined, undefined, { "Device-Token": "" })],
  ]) {
    const r = await request();
    assert.equal(r.http, 409, "another device cannot " + label);
    assert.match(r.message, refused);
    assert.equal(JSON.stringify(r).includes(moved.attempt.questions[1].stem), false, "no question text reaches the other device");
  }
  const still = await send(one.key, "/stage2/exam/session");
  assert.equal(still.http, 200, "the original device carries on");
  assert.equal(still.attempt.revision, moved.attempt.revision, "nothing was changed from the other device");
  assert.equal((await store.attempts().findOne({ _id: doc._id })).status, "in_progress");
  // Once the stage is over the binding ends, so the student is not stuck if they continue elsewhere.
  assert.equal((await send(one.key, path2 + "/submit", "POST")).stage, "result");
  assert.equal((await send(one.key, "/stage2/exam/session", "GET", undefined, undefined, elsewhere())).stage, "result");

  // ------------------------------------------------------------ Stage 3: one attempt per device
  const written = await send(one.key, "/stage3/start", "POST", { code: await code(3, "A") });
  assert.equal(written.http, 200);
  const path3 = "/stage3/" + written.attempt.id;
  for (const request of [
    () => send(one.key, "/stage3/session", "GET", undefined, undefined, elsewhere()),
    () => send(one.key, path3, "PATCH", { action: "visit", index: 1, revision: written.attempt.revision }, undefined, elsewhere()),
    () => send(one.key, path3 + "/submit", "POST", {}, undefined, elsewhere()),
  ]) {
    const r = await request();
    assert.equal(r.http, 409);
    assert.match(r.message, refused);
  }
  const sameDevice3 = await send(one.key, "/stage3/session");
  assert.equal(sameDevice3.http, 200);
  assert.equal(sameDevice3.attempt.expiresAt, written.attempt.expiresAt, "a refresh keeps the same Stage 3 deadline");
  assert.ok((await send(one.key, path3 + "/submit", "POST", {})).attempt.submittedAt);

  // ------------------------------------------------------------ Stage 4: one attempt per device
  const fourth = await send(one.key, "/stage4/start", "POST", { consent: true });
  assert.equal(fourth.http, 200);
  for (const request of [
    () => send(one.key, "/stage4/session", "GET", undefined, undefined, elsewhere()),
    () => send(one.key, "/stage4/session", "PATCH", { index: 1, revision: fourth.attempt.revision, activeMs: 100 }, undefined, elsewhere()),
    () => send(one.key, "/stage4/submit", "POST", { revision: fourth.attempt.revision }, undefined, elsewhere()),
  ]) {
    const r = await request();
    assert.equal(r.http, 409);
    assert.match(r.message, refused);
  }
  const sameDevice4 = await send(one.key, "/stage4/session");
  assert.equal(sameDevice4.http, 200);
  assert.equal(sameDevice4.attempt.expiresAt, fourth.attempt.expiresAt, "a refresh keeps the same Stage 4 deadline");

  // ------------------------------------------------------------ Retry: a different set, on the new device
  const approve = async (key, stage) => {
    assert.equal((await send(key, "/retry", "POST", { stage, reason: "technical" }, undefined, elsewhere())).http, 201, "a retry can be requested from any device");
    const pending = await admin("/retries", { status: "pending" });
    assert.equal(pending.length, 1);
    assert.equal((await admin(`/retries/${pending[0].id}/approve`, { note: "Device failed" })).http, 200);
  };
  for (const set of ["A", "B", "C"]) {
    const s = await stage1("Retry Candidate " + set);
    const first = await send(s.key, "/stage2/exam/start", "POST", { code: await code(2, set) });
    assert.equal((await store.attempts().findOne({ _id: first.attempt.id })).setId, set);
    await approve(s.key, 2);
    const newDevice = elsewhere();
    const again = await send(s.key, "/stage2/exam/start", "POST", {}, undefined, newDevice);
    assert.equal(again.http, 200, "the approved retry starts on the student's new device");
    assert.equal(again.attempt.id, first.attempt.id, "same attempt ID keeps later stages linked");
    assert.notEqual((await store.attempts().findOne({ _id: first.attempt.id })).setId, set, "the retry uses a different Stage 2 set");
    assert.equal((await send(s.key, "/stage2/exam/session", "GET", undefined, undefined, newDevice)).http, 200);
    assert.equal((await send(s.key, "/stage2/exam/session")).http, 409, "the earlier device no longer opens the new attempt");
  }
  const two = await stage1("Integrity Candidate Two");
  await stage2(two.key, "B", true);
  const case1 = await send(two.key, "/stage3/start", "POST", { code: await code(3, "B") });
  assert.equal((await s3.written().findOne({ _id: case1.attempt.id })).setId, "B");
  await approve(two.key, 3);
  const case2 = await send(two.key, "/stage3/start", "POST", {});
  assert.equal(case2.http, 200);
  assert.notEqual((await s3.written().findOne({ _id: case2.attempt.id })).setId, "B", "the retry uses a different Stage 3 set");
  assert.equal("setId" in case2.attempt, false, "the set stays hidden from the student");
});
