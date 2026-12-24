// December 2026 workflow: registration fields and duplicates, Stage 2/3 access codes (expiry, revocation, device and
// student limits, resume, concurrency), restricted testing aids, student-only radar results, Stage 4 timing and the
// pseudonymised pilot export. Needs a disposable MongoDB replica set and the private banks and scoring configuration.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const m = require("mongoose");

const needed = ["backend/private/bank.json", "backend/private/stage3.json", "backend/private/stage4-bank-r3.json",
  "backend/private/scoring/bfsi-scoring-config-r3.json"];
const skip = !process.env.TEST_MONGODB_URI || !needed.every((f) => fs.existsSync(f));

test("Registration, access codes, testing aids, student results and pilot export", { skip }, async (t) => {
  const { fixtures, registration } = require("./fixtures.cjs");
  const store = require("../backend/dist/assessment/store");
  const { Student } = require("../backend/dist/student");
  const { createApp } = require("../backend/dist/app");
  const { configure } = require("../backend/dist/eligibility");
  const { seedStage3 } = require("../backend/dist/stage3/bank");
  const s3 = require("../backend/dist/stage3/store");
  const s4 = require("../backend/dist/stage4/store");
  const { initReports } = require("../backend/dist/scoring/report");
  const codesStore = require("../backend/dist/access/codes");
  const { stage4Sections } = require("../shared/dist/index.js");

  const dbName = "bfsi_workflow_test_" + randomUUID().replaceAll("-", "");
  process.env.ASSESSMENT_COHORT = "unit-" + dbName;
  const adminKey = randomUUID();
  const testerKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = adminKey;
  process.env.TESTER_KEYS = testerKey;
  delete process.env.TESTING_MODE;
  delete process.env.STAGE4_INTERNAL_ACCESS_KEY;
  await m.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 3000 });
  t.after(async () => {
    delete process.env.TESTER_KEYS;
    delete process.env.TESTING_MODE;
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
  const server = await new Promise((resolve) => {
    const s = createApp(configure(), []).listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
  const fx = fixtures(api, adminKey);
  const { send, admin, stage1, stage2, stage3, stage4 } = fx;

  // ================================================================ Registration
  const body = registration("Fictional Registrant", { email: "Registrant@Example.com", mobile: "+91 99999 00001" });
  const key = randomUUID();
  const first = await send(key, "/stage1/submit", "POST", body);
  assert.equal(first.http, 201);
  assert.match(first.studentId, /^[0-9a-f]{24}$/, "registration returns a unique student ID");
  const saved = await Student.findById(first.studentId).lean();
  assert.equal(saved.registration.age, Math.floor((Date.now() - Date.parse("2004-06-15")) / (365.2425 * 864e5)));
  assert.equal(saved.registration.emailKey, "registrant@example.com");
  assert.equal(saved.registration.mobileKey, "919999900001");
  assert.equal((await send(key, "/stage1/submit", "POST", body)).http, 200, "an identical retry is idempotent");
  const dupEmail = await send(randomUUID(), "/stage1/submit", "POST", registration("Other", { email: "registrant@example.COM" }));
  assert.equal(dupEmail.http, 409);
  assert.match(dupEmail.message, /email address already exists/);
  const dupMobile = await send(randomUUID(), "/stage1/submit", "POST", registration("Other", { mobile: "9199999-00001" }));
  assert.equal(dupMobile.http, 409);
  assert.match(dupMobile.message, /mobile number already exists/);
  assert.equal((await send(randomUUID(), "/stage1/submit", "POST", registration("Young", { dateOfBirth: "2020-01-01" }))).http, 201, "no age limits");
  assert.equal((await send(randomUUID(), "/stage1/submit", "POST", registration("Future", { dateOfBirth: "2999-01-01" }))).http, 422);
  assert.equal((await send(randomUUID(), "/stage1/submit", "POST", { ...registration("Aged"), age: 40 })).http, 422,
    "the age is derived on the server, never accepted from the client");
  const record = await admin("/students/" + first.studentId);
  assert.equal(record.http, 200);
  assert.equal(record.registration.email, "Registrant@Example.com");
  assert.equal(record.stage2, null);
  assert.equal((await send(key, "/admin/students/" + first.studentId, "POST", {})).http, 401, "students cannot read records");

  // ================================================================ Access codes
  assert.equal((await send(key, "/admin/codes/generate", "POST", { stage: 2, setId: "B" })).http, 401);
  assert.equal((await admin("/codes/generate", { stage: 4, setId: "B" })).http, 422);
  const list = await admin("/codes/generate", { stage: 2, setId: "B" });
  const code = list.find((c) => c.stage === 2 && c.setId === "B");
  assert.match(code.code, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/, "unambiguous 8-character code");
  assert.equal(code.expiresAt - code.createdAt, 2 * 60 * 60 * 1000, "valid for two hours");
  assert.equal(code.status, "active");
  assert.equal(code.uses, 0);
  // Codes are unpredictable: 200 generated codes are all different.
  for (let i = 0; i < 20; i++) await codesStore.generateCode(2, "A", "test");
  const all = await codesStore.accessCodes().find({}).toArray();
  assert.equal(new Set(all.map((c) => c._id)).size, all.length);

  // Students never learn the question set: not from code checks, attempt views, question IDs or diagram addresses.
  const hidesSet = (view) => {
    const text = JSON.stringify(view);
    assert.equal(view.setId, undefined);
    assert.doesNotMatch(text, /"setId"|[ABC]-\d{3}|"[ABC][123]"|assets\/assessment/, "question set leaked to a student");
  };
  const set2 = async (id) => (await store.attempts().findOne({ _id: id })).setId;
  // Checking a code consumes nothing and does not reveal the set; codes are stage-specific; lower case and no hyphen are accepted.
  const check = await send(key, "/stage2/exam/code", "POST", { code: code.code.toLowerCase().replace("-", "") });
  assert.equal(check.http, 200);
  hidesSet(check);
  assert.equal((await send(key, "/stage3/code", "POST", { code: code.code })).http, 403, "Stage 3 needs Stage 2 first");
  assert.equal((await send(key, "/stage2/exam/code", "POST", { code: "ZZZZ-ZZZZ" })).http, 404);
  assert.equal((await send(key, "/stage2/exam/code", "POST", { code: "x" })).http, 422);
  assert.equal((await codesStore.accessCodes().findOne({ _id: code.code.replace("-", "") })).uses, 0);
  // Without a code (and not a tester) a student cannot start or choose a set.
  assert.equal((await send(key, "/stage2/exam/start", "POST", {})).http, 422);
  assert.equal((await send(key, "/stage2/exam/start", "POST", { setId: "A" })).http, 403);

  // Start with the code: the code fixes the set. Concurrent double starts create one attempt and one use.
  const [a1, a2] = await Promise.all([
    send(key, "/stage2/exam/start", "POST", { code: code.code }),
    send(key, "/stage2/exam/start", "POST", { code: code.code }),
  ]);
  assert.equal(a1.http, 200);
  assert.equal(a1.attempt.id, a2.attempt.id);
  hidesSet(a1.attempt);
  assert.equal(await set2(a1.attempt.id), "B", "the code fixes the set on the server");
  assert.ok(a1.attempt.questions.every((q, i) => q.id === "q" + String(i + 1).padStart(2, "0")));
  const pictured = a1.attempt.questions.find((q) => q.visualUrl);
  if (pictured) {
    const img = await fetch(api + pictured.visualUrl);
    assert.equal(img.status, 200);
    assert.match(img.headers.get("content-type"), /image\/svg\+xml/);
    assert.equal((await fetch(api + "/stage2/visual/" + randomUUID() + "/q01")).status, 404);
  }
  // Answers saved by alias land on the right bank question.
  const visited = await send(key, "/stage2/exam/" + a1.attempt.id, "PATCH", { action: "save", revision: a1.attempt.revision, id: "q01",
    response: { answer: a1.attempt.questions[0].options[0]?.id ?? "1", eliminated: [], marked: false } });
  assert.equal(visited.http, 200);
  hidesSet(visited.attempt);
  const savedTo = await store.attempts().findOne({ _id: a1.attempt.id });
  assert.ok(savedTo.responses[savedTo.order[0]], "alias q01 maps to the first bank question in this attempt");
  assert.equal((await send(key, "/stage2/exam/" + a1.attempt.id, "PATCH", { action: "save", revision: visited.attempt.revision, id: savedTo.order[0],
    response: { answer: "", eliminated: [], marked: false } })).http, 422, "bank IDs are not accepted from students");
  // Refresh / reconnect resumes without another use; a different code cannot change the set.
  const other = (await admin("/codes/generate", { stage: 2, setId: "C" })).find((c) => c.setId === "C" && c.uses === 0);
  const resumed = await send(key, "/stage2/exam/start", "POST", { code: other.code });
  assert.equal(resumed.attempt.id, a1.attempt.id);
  hidesSet(resumed.attempt);
  let listed = (await admin("/codes")).find((c) => c.code === code.code);
  assert.equal(listed.uses, 1);
  assert.equal(listed.attempts[0].studentId, first.studentId);
  assert.equal(listed.attempts[0].attemptId, a1.attempt.id);
  assert.equal((await admin("/codes")).find((c) => c.code === other.code).uses, 0);

  // The same device cannot start a second attempt (another student) with the same code.
  const sharedDevice = fx.device(key);
  const second = await stage1("Fictional Second Student");
  const fromSameDevice = await send(second.key, "/stage2/exam/start", "POST", { code: code.code }, undefined, { "Device-Token": sharedDevice });
  assert.equal(fromSameDevice.http, 409);
  assert.match(fromSameDevice.message, /device has already started/);
  assert.equal((await send(second.key, "/stage2/exam/start", "POST", { code: code.code }, undefined, { "Device-Token": "not-a-uuid" })).http, 400);
  // Other devices may share the code: a class of thirty starts at the same moment on their own devices.
  const crowd = await Promise.all(Array.from({ length: 30 }, (_, i) => stage1("Fictional Crowd " + i)));
  const startedAt = Date.now();
  const starts = await Promise.all(crowd.map((s) => send(s.key, "/stage2/exam/start", "POST", { code: code.code })));
  const crowdMs = Date.now() - startedAt;
  assert.deepEqual(starts.map((s) => s.http), Array(30).fill(200));
  assert.ok(crowdMs < 10_000, `thirty simultaneous starts took ${crowdMs} ms`);
  assert.deepEqual(await Promise.all(starts.map((s) => set2(s.attempt.id))), Array(30).fill("B"));
  assert.equal(new Set(starts.map((s) => s.attempt.id)).size, 30);
  // Every attempt holds its own memory items, and no item is left reserved without an attempt.
  const crowdAttempts = await store.attempts().find({ _id: { $in: starts.map((s) => s.attempt.id) } }).toArray();
  for (const type of ["number", "word"])
    assert.equal(new Set(crowdAttempts.map((a) => a.memory[type].stimulusId)).size, 30, "distinct " + type + " items");
  const reservedItems = await store.stimuli().find({ status: "reserved" }).toArray();
  const live = new Set((await store.attempts().find({}, { projection: { _id: 1 } }).toArray()).map((a) => a._id));
  assert.equal(reservedItems.filter((x) => !live.has(x.attemptId)).length, 0, "no orphaned reservations");
  listed = (await admin("/codes")).find((c) => c.code === code.code);
  assert.equal(listed.uses, 31);
  assert.equal(listed.attempts.length, 31);

  // Expiry: no new attempts, but a student who started before expiry continues normally.
  await codesStore.accessCodes().updateOne({ _id: code.code.replace("-", "") }, { $set: { expiresAt: Date.now() - 1000 } });
  const expired = await send(second.key, "/stage2/exam/start", "POST", { code: code.code });
  assert.equal(expired.http, 410);
  assert.match(expired.message, /expired/);
  assert.equal((await send(second.key, "/stage2/exam/code", "POST", { code: code.code })).http, 410);
  const inProgress = await send(key, "/stage2/exam/session");
  assert.equal(inProgress.stage, "exam");
  const q0 = inProgress.attempt.questions[0];
  const keep = await send(key, "/stage2/exam/" + a1.attempt.id, "PATCH", {
    action: "save", id: q0.id, revision: inProgress.attempt.revision,
    response: { answer: q0.options[0]?.id ?? "1", marked: false, eliminated: [] },
  });
  assert.equal(keep.http, 200, "an expired code does not stop an attempt already started");
  assert.equal(keep.attempt.expiresAt - keep.attempt.startedAt, 30 * 60 * 1000, "normal 30-minute duration");
  assert.equal((await admin("/codes")).find((c) => c.code === code.code).status, "expired");

  // Revocation.
  const revocable = (await admin("/codes/generate", { stage: 2, setId: "A" })).find((c) => c.setId === "A" && c.uses === 0 && c.status === "active");
  assert.equal((await send(second.key, "/admin/codes/" + revocable.code + "/revoke", "POST", {})).http, 401);
  const revoked = await admin("/codes/" + revocable.code + "/revoke");
  assert.equal(revoked.find((c) => c.code === revocable.code).status, "revoked");
  const refused = await send(second.key, "/stage2/exam/start", "POST", { code: revocable.code });
  assert.equal(refused.http, 410);
  assert.match(refused.message, /withdrawn/);
  assert.equal((await admin("/codes/QQQQ-QQQQ/revoke")).http, 404);

  // Stage 3 codes are separate: a Stage 2 code is refused, and Stage 3 usage is counted independently.
  await stage2(second.key, "A", false);
  const s2code = (await admin("/codes/generate", { stage: 2, setId: "C" })).find((c) => c.stage === 2 && c.setId === "C" && c.status === "active");
  assert.equal((await send(second.key, "/stage3/start", "POST", { code: s2code.code })).http, 404);
  const s3code = (await admin("/codes/generate", { stage: 3, setId: "C" })).find((c) => c.stage === 3 && c.setId === "C");
  const written = await send(second.key, "/stage3/start", "POST", { code: s3code.code });
  assert.equal(written.http, 200);
  hidesSet(written.attempt);
  assert.equal((await s3.written().findOne({ _id: written.attempt.id })).setId, "C");
  assert.deepEqual(written.attempt.questions.map((q) => q.id), ["c1", "c2", "c3"]);
  assert.equal(written.attempt.expiresAt - written.attempt.startedAt, 20 * 60 * 1000);
  assert.equal(written.attempt.questions.some((q) => q.reference), false, "no expected answers for students");
  assert.equal((await admin("/codes")).find((c) => c.code === s3code.code).uses, 1);

  // ================================================================ Testing aids are restricted
  const id2 = a1.attempt.id;
  const session = await send(key, "/stage2/exam/session");
  assert.equal(session.attempt.showAnswers, false);
  assert.equal(session.attempt.questions.some((q) => q.hint), false, "no answers without testing mode");
  const asTester = { "Tester-Key": testerKey };
  // Testing mode off: even a valid tester key is ignored.
  assert.equal((await send(key, "/stage2/exam/session", "GET", undefined, undefined, asTester)).attempt.showAnswers, false);
  assert.equal((await send(key, "/stage2/exam/" + id2, "PATCH", { action: "autofill", mode: "correct", revision: session.attempt.revision }, undefined, asTester)).http, 403);
  process.env.TESTING_MODE = "true";
  const tester = await send(key, "/stage2/exam/session", "GET", undefined, undefined, asTester);
  assert.equal(tester.attempt.showAnswers, true);
  assert.ok(tester.attempt.questions.filter((q) => !q.memory).every((q) => q.hint?.answer), "testers see every answer");
  assert.equal((await send(key, "/stage2/exam/session", "GET", undefined, undefined, { "Tester-Key": "wrong" })).attempt.showAnswers, false);
  assert.equal((await send(key, "/stage2/exam/" + id2, "PATCH", { action: "autofill", mode: "correct", revision: tester.attempt.revision })).http, 403,
    "students without a tester key cannot autofill");
  // The random-answer testing button is removed: students cannot autofill in any mode.
  const random = await send(key, "/stage2/exam/" + id2, "PATCH", { action: "autofill", mode: "random", revision: tester.attempt.revision });
  assert.equal(random.http, 403, "random fill is off");
  const correct = await send(key, "/stage2/exam/" + id2, "PATCH", { action: "autofill", mode: "correct", revision: tester.attempt.revision }, undefined, asTester);
  assert.equal(correct.http, 200);
  const stored = await store.attempts().findOne({ _id: id2 });
  const bank = await store.bankFor(stored.bankVersion, stored.setId);
  const { itemResults } = require("../backend/dist/assessment/domain");
  assert.equal(itemResults(stored, bank).details.filter((d) => d.status === "correct").length, 50, "all-correct fill");
  const partial = await send(key, "/stage2/exam/" + id2, "PATCH", { action: "autofill", mode: "partial", revision: correct.attempt.revision }, undefined, asTester);
  const half = itemResults(await store.attempts().findOne({ _id: id2 }), bank).details.filter((d) => d.status === "correct").length;
  assert.ok(half >= 24 && half <= 26, "partial fill is about half correct, got " + half);
  const blank = await send(key, "/stage2/exam/" + id2, "PATCH", { action: "autofill", mode: "blank", revision: partial.attempt.revision }, undefined, asTester);
  assert.equal(Object.values(blank.attempt.responses).filter((r) => r.answer).length, 0, "unanswered fill");
  // Incomplete submission is allowed and idempotent.
  const [done, again] = await Promise.all([send(key, "/stage2/exam/" + id2 + "/submit", "POST"), send(key, "/stage2/exam/" + id2 + "/submit", "POST")]);
  assert.equal(done.stage, "result");
  assert.deepEqual(done.attempt, again.attempt);
  assert.equal((await store.attempts().findOne({ _id: id2 })).result.answered, 0);
  // Stage 3 autofill modes for testers.
  const w = written.attempt;
  const incomplete = await send(second.key, "/stage3/" + w.id, "PATCH", { action: "autofill", mode: "incomplete", revision: w.revision }, undefined, asTester);
  assert.equal(Object.values(incomplete.attempt.responses).filter((r) => r.words > 0).length, 1);
  assert.ok(incomplete.attempt.questions.every((q) => q.reference), "testers see expected answers");
  assert.equal((await send(second.key, "/stage3/" + w.id, "PATCH", { action: "autofill", mode: "sample", revision: incomplete.attempt.revision })).http, 403);
  // Stage 4: highest- and lowest-rated fills; personality items get valid 1–5 responses.
  const st4 = await send(second.key, "/stage4/start", "POST", { consent: true });
  assert.equal(st4.http, 403, "Stage 4 opens after Stage 3 submission");
  await send(second.key, "/stage3/" + w.id + "/submit", "POST", {});
  const begun = await send(second.key, "/stage4/start", "POST", { consent: true });
  assert.equal(begun.http, 200);
  assert.equal((await send(second.key, "/stage4/autofill", "POST", { revision: begun.attempt.revision })).http, 403);
  const high = await send(second.key, "/stage4/autofill", "POST", { revision: begun.attempt.revision, mode: "high" }, undefined, asTester);
  assert.equal(high.http, 200);
  const att4 = await s4.stage4Attempts().findOne({ studentId: second.studentId });
  for (const q of att4.bank[2]) assert.equal(q.options.find((o) => o.id === att4.answers[q.id].optionId).score, Math.max(...q.options.map((o) => o.score)));
  for (const q of att4.bank[0]) assert.ok(["1", "2", "3", "4", "5"].includes(att4.answers[q.id].optionId));
  const low = await send(second.key, "/stage4/autofill", "POST", { revision: high.attempt.revision, mode: "low" }, undefined, asTester);
  const att4low = await s4.stage4Attempts().findOne({ studentId: second.studentId });
  for (const q of att4low.bank[2]) assert.equal(q.options.find((o) => o.id === att4low.answers[q.id].optionId).score, Math.min(...q.options.map((o) => o.score)));
  assert.equal(low.attempt.submittedAt, undefined, "autofill never submits");
  delete process.env.TESTING_MODE;

  // ================================================================ Stage 4 timing (unchanged: 12 + 3 + 15 + 5 = 35 minutes)
  assert.deepEqual(stage4Sections.map((s) => s.minutes), [12, 3, 15, 5]);
  assert.equal(stage4Sections.reduce((sum, s) => sum + s.questions, 0), 93);
  assert.equal(begun.attempt.expiresAt - begun.serverNow <= 12 * 60 * 1000 && begun.attempt.expiresAt - begun.serverNow > 11 * 60 * 1000, true);

  // ================================================================ Student results: parameters only
  const three = await stage1("Fictional Results Student");
  let results = await send(three.key, "/results");
  assert.equal(results.status, "in_progress");
  assert.equal(results.parameters, undefined);
  assert.equal((await send(randomUUID(), "/results")).http, 403);
  await stage2(three.key, "A", true);
  const w3 = await stage3(three.key, "B");
  await stage4(three, true);
  results = await send(three.key, "/results");
  assert.equal(results.status, "awaiting_evaluation");
  const view = await admin("/stage3/" + w3);
  await admin("/stage3/" + w3 + "/evaluate", {
    evaluator: "Workflow evaluator",
    lines: view.cases.map((c) => ({ questionId: c.id, approachIndex: c.approaches.find((a) => a.tier === "T1").index, levels: [3, 3, 3, 3, 3] })),
  });
  results = await send(three.key, "/results");
  assert.equal(results.status, "ready");
  assert.equal(results.parameters.length, 20, "all 20 parameters, including overall personality");
  assert.deepEqual(results.parameters.map((p) => p.id), Array.from({ length: 20 }, (_, i) => "P" + String(i + 1).padStart(2, "0")));
  assert.ok(results.parameters.every((p) => p.score === null || /^\d{1,2}\.\d{2}$/.test(p.score)));
  const { http: _status, ...studentBody } = results; // "http" is added by the test fixture
  assert.deepEqual(Object.keys(studentBody).sort(), ["generatedAt", "parameters", "stages", "status"]);
  const text = JSON.stringify(studentBody);
  for (const hidden of ["categor", "combined", "classification", "quadrant", "Go-Getter", "Strategic", "weight", "exact", "evaluator", "proctor", "percentage"])
    assert.equal(text.toLowerCase().includes(hidden.toLowerCase()), false, "student results must not include " + hidden);
  // The admin report still has everything.
  const full = await admin("/reports/" + three.studentId);
  assert.equal(full.categories.length, 5);
  assert.ok(full.combined);
  // Student keys cannot reach admin data or developer reviews.
  for (const path of ["/admin/dashboard", "/admin/reports/" + three.studentId, "/admin/export", "/admin/codes", "/admin/candidates"])
    assert.equal((await send(three.key, path, "POST", {})).http, 401);
  // The developer review pages no longer exist, even with an administrator key.
  for (const path of ["/stage2/exam/review", "/stage3/review", "/stage4/review", "/stage1/review"])
    assert.equal((await send(three.key, path, "POST", {}, adminKey)).http, 404);

  // ================================================================ Pilot export
  assert.equal((await send(three.key, "/admin/export", "POST", {})).http, 401);
  const exported = await admin("/export");
  assert.equal(exported.http, 200);
  const dump = JSON.stringify(exported);
  for (const secret of ["Fictional", "example.com", "+91", "2004-06-15", three.studentId, "A structured answer"])
    assert.equal(dump.includes(secret), false, "export must not contain " + secret);
  assert.ok(exported.students.length >= 3);
  assert.ok(exported.students.every((s) => /^[0-9a-f]{16}$/.test(s.pid)));
  assert.equal(exported.summary.completion.stage2.started, exported.students.filter((s) => s.stage2).length);
  assert.equal(exported.summary.sets.length, 3);
  assert.ok(exported.summary.stage2ItemDifficulty.length > 0);
  assert.deepEqual(Object.keys(exported.summary.traitReliability).sort(), ["A", "C", "E", "H", "O", "X"].sort());
  assert.equal(exported.stage3Marks.filter((x) => x.levels).length >= 3, true);
  assert.ok(exported.meta.cautions.some((c) => c.includes("validates")) || exported.meta.cautions.some((c) => c.includes("validate")));
  const results3 = exported.students.find((s) => s.status);
  assert.equal(Object.keys(results3.parameters).length, 20);
});
