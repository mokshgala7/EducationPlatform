// Proctoring API: camera notice agreement, activity logging (tab switches, focus loss, camera interruptions,
// reloads), admin access, retention and deletion. No video is recorded or accepted.
// Needs a disposable MongoDB replica set (TEST_MONGODB_URI) and the private banks.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const m = require("mongoose");

const needed = ["backend/private/bank.json", "backend/private/stage3.json", "backend/private/stage4-bank-r3.json",
  "backend/private/scoring/bfsi-scoring-config-r3.json"];
const skip = !process.env.TEST_MONGODB_URI || !needed.every((f) => fs.existsSync(f));

const counts = (c) => ({ tabSwitches: 0, windowBlurs: 0, fullscreenExits: 0, awayMs: 0, cameraInterruptions: 0, ...c });

test("Proctoring never feeds scoring and the camera feed never leaves the browser", () => {
  const roots = ["backend/src/scoring", "backend/src/stage3", "backend/src/stage4", "backend/src/assessment"];
  for (const root of roots)
    for (const file of fs.readdirSync(root))
      assert.doesNotMatch(fs.readFileSync(path.join(root, file), "utf8"), /proctoring/i, `${root}/${file} must not depend on proctoring`);
  const files = (dir) => fs.readdirSync(dir, { recursive: true }).filter((f) => /\.(ts|tsx)$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n");
  const frontend = files("frontend/src"), backend = files("backend/src");
  assert.doesNotMatch(frontend, /MediaRecorder|captureStream|toDataURL|toBlob|drawImage/, "no recording or frame capture in the browser");
  assert.doesNotMatch(backend, /GridFS|express\.raw|octet-stream/, "the API accepts no video or image data");
  assert.match(fs.readFileSync("frontend/src/proctoring/useProctoring.ts", "utf8"), /audio: false/, "audio is never requested");
});

test("Proctoring API: notice agreement, tab-switch and camera logging, admin access, retention and deletion", { skip }, async (t) => {
  const { fixtures } = require("./fixtures.cjs");
  const store = require("../backend/dist/assessment/store");
  const { Student } = require("../backend/dist/student");
  const { createApp } = require("../backend/dist/app");
  const { configure } = require("../backend/dist/eligibility");
  const { seedStage3 } = require("../backend/dist/stage3/bank");
  const s3 = require("../backend/dist/stage3/store");
  const s4 = require("../backend/dist/stage4/store");
  const { initReports } = require("../backend/dist/scoring/report");
  const proctoring = require("../backend/dist/proctoring/store");
  const { proctoringNoticeVersion } = require("../shared/dist/index.js");

  const dbName = "bfsi_proctoring_test_" + randomUUID().replaceAll("-", "");
  process.env.ASSESSMENT_COHORT = "unit-" + dbName;
  const adminKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = adminKey;
  delete process.env.STAGE4_INTERNAL_ACCESS_KEY;
  delete process.env.PROCTORING_LOG_RETENTION_DAYS;
  delete process.env.PROCTORING_ENABLED;
  await m.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 3000 });
  t.after(async () => {
    await m.connection.dropDatabase();
    await m.disconnect();
  });
  await Student.init();
  await store.seed();
  await s3.initStage3();
  await seedStage3();
  await s4.initStage4();
  await initReports();
  const server = await new Promise((resolve) => {
    const s = createApp(configure(), []).listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
  const fixturesApi = fixtures(api, adminKey);
  const { send, admin, stage1, stage2 } = fixturesApi;
  const events = (key, list, sentAt = Date.now()) => send(key, "/proctoring/events", "POST", { sentAt, events: list });
  const consent = (key, stage, noticeVersion = proctoringNoticeVersion) =>
    send(key, "/proctoring/consent", "POST", { stage, noticeVersion, consent: true });

  const one = await stage1("Fictional Proctored One");
  const two = await stage1("Fictional Proctored Two");

  // ---- identity and notice agreement
  assert.equal((await send(randomUUID(), "/proctoring/status?stage=2")).http, 403, "unknown students are refused");
  let status = await send(one.key, "/proctoring/status?stage=2");
  assert.equal(status.http, 200);
  assert.equal(status.consent, false);
  assert.deepEqual(status.policy, { enabled: true, logRetentionDays: 180 });
  assert.deepEqual(status.counts, counts({}));
  assert.deepEqual(status.totals, counts({}));
  assert.equal((await send(one.key, "/proctoring/status?stage=1")).http, 422, "Stage 1 is not proctored");
  assert.equal((await consent(one.key, 2, "old-notice")).http, 409, "agreement to an outdated notice is refused");
  assert.equal((await send(one.key, "/proctoring/consent", "POST", { stage: 2, noticeVersion: proctoringNoticeVersion, consent: false })).http, 422);
  status = await consent(one.key, 2);
  assert.equal(status.consent, true);
  assert.equal((await send(one.key, "/proctoring/status?stage=3")).consent, false, "agreement is recorded per stage");

  // ---- no endpoint accepts camera data
  for (const [method, route] of [["POST", "/proctoring/recordings"], ["PUT", "/proctoring/recordings/x/chunks/0"], ["POST", "/proctoring/frames"]]) {
    const r = await fetch(api + route, { method, headers: { "Idempotency-Key": one.key, "Content-Type": "application/octet-stream" }, body: Buffer.alloc(64) });
    assert.ok([404, 400, 422].includes(r.status), `${method} ${route} must not accept media (got ${r.status})`);
  }

  const attempt2 = (await send(one.key, "/stage2/exam/start", "POST", { code: await fixturesApi.code(2, "A") })).attempt.id;

  // ---- tab-switch and camera events: deduplicated by ID, durations recorded
  const away1 = randomUUID(), away2 = randomUUID(), cam = randomUUID();
  const t0 = Date.now() - 60_000;
  let e = await events(one.key, [{ id: away1, stage: 2, attemptId: attempt2, kind: "away", cause: "window_blur", startedAt: t0 }]);
  assert.equal(e.http, 200);
  assert.equal(e.counts[2].windowBlurs, 1, "a focus loss starts as a window blur");
  assert.equal(e.counts[2].tabSwitches, 0);
  e = await events(one.key, [{ id: away1, stage: 2, attemptId: attempt2, kind: "away", cause: "tab_hidden", startedAt: t0, endedAt: t0 + 12_000 }]);
  assert.equal(e.counts[2].tabSwitches, 1, "start and end of one absence count once");
  assert.equal(e.counts[2].windowBlurs, 0, "a blur that became a tab switch is counted only as a tab switch");
  assert.equal(e.counts[2].awayMs, 12_000);
  assert.equal((await proctoring.proctoringEvents().findOne({ _id: one.studentId + ":" + away1 })).cause, "tab_hidden", "cause refined when the absence ends");
  e = await events(one.key, [{ id: away1, stage: 2, attemptId: attempt2, kind: "away", startedAt: t0, endedAt: t0 + 99_000 }]);
  assert.equal(e.counts[2].awayMs, 12_000, "a replayed event cannot change a recorded duration");
  e = await events(one.key, [
    { id: away2, stage: 2, attemptId: attempt2, kind: "away", cause: "tab_hidden", startedAt: t0 + 20_000, endedAt: t0 + 25_000 },
    { id: cam, stage: 2, attemptId: attempt2, kind: "camera", cause: "disconnected", startedAt: t0 + 30_000, endedAt: t0 + 40_000 },
    { id: randomUUID(), stage: 2, attemptId: attempt2, kind: "reload", cause: "page_reloaded", startedAt: t0 + 41_000, endedAt: t0 + 43_000 },
  ]);
  assert.deepEqual(e.counts[2], counts({ tabSwitches: 2, awayMs: 17_000, cameraInterruptions: 1 }), "reloads are logged but not counted as tab switches");
  assert.deepEqual(e.totals, e.counts[2], "totals cover every stage");
  // The same batch sent twice (a retry after a lost response) changes nothing.
  e = await events(one.key, [{ id: away2, stage: 2, attemptId: attempt2, kind: "away", cause: "tab_hidden", startedAt: t0 + 20_000, endedAt: t0 + 25_000 }]);
  assert.deepEqual(e.counts[2], counts({ tabSwitches: 2, awayMs: 17_000, cameraInterruptions: 1 }));
  // Window blur that stays a blur, and full-screen exits (start and end share one ID).
  const blur = randomUUID(), fs1 = randomUUID();
  e = await events(one.key, [
    { id: blur, stage: 2, attemptId: attempt2, kind: "away", cause: "window_blur", startedAt: t0 + 44_000, endedAt: t0 + 46_000 },
    { id: fs1, stage: 2, attemptId: attempt2, kind: "fullscreen", cause: "exited_fullscreen", startedAt: t0 + 47_000 },
  ]);
  e = await events(one.key, [{ id: fs1, stage: 2, attemptId: attempt2, kind: "fullscreen", cause: "exited_fullscreen", startedAt: t0 + 47_000, endedAt: t0 + 50_000 }]);
  assert.deepEqual(e.counts[2], counts({ tabSwitches: 2, windowBlurs: 1, fullscreenExits: 1, awayMs: 19_000, cameraInterruptions: 1 }));
  // Clock skew: a student clock 10 minutes fast is corrected using the batch send time.
  const skewed = randomUUID();
  await events(one.key, [{ id: skewed, stage: 2, attemptId: attempt2, kind: "away", startedAt: Date.now() + 600_000 - 5_000, endedAt: Date.now() + 600_000 - 2_000 }], Date.now() + 600_000);
  const stored = await proctoring.proctoringEvents().findOne({ _id: one.studentId + ":" + skewed });
  assert.ok(Math.abs(stored.startedAt - (Date.now() - 5_000)) < 3_000, "skew corrected");
  assert.equal(stored.durationMs, 3_000);
  // Events for someone else's attempt are ignored; malformed events are refused.
  e = await events(two.key, [{ id: randomUUID(), stage: 2, attemptId: attempt2, kind: "away", startedAt: Date.now() }]);
  assert.deepEqual(e.counts, {});
  assert.equal((await events(one.key, [{ id: "x", stage: 2, attemptId: attempt2, kind: "away", startedAt: 1 }])).http, 422);
  assert.equal((await events(one.key, [{ id: randomUUID(), stage: 2, attemptId: attempt2, kind: "recording", startedAt: Date.now() }])).http, 422);
  // Counts survive a refresh: they come from the server.
  const refreshed = await send(one.key, `/proctoring/status?stage=2&attemptId=${attempt2}`);
  assert.equal(refreshed.counts.tabSwitches, 3);
  assert.equal(refreshed.counts.fullscreenExits, 1);

  // ---- counts are per stage
  await store.attempts().updateOne({ _id: attempt2 }, { $set: { responses: {} } });
  assert.equal((await send(one.key, "/stage2/exam/" + attempt2 + "/submit", "POST")).stage, "result");
  const started3 = await send(one.key, "/stage3/start", "POST", { code: await fixturesApi.code(3, "C") });
  e = await events(one.key, [{ id: randomUUID(), stage: 3, attemptId: started3.attempt.id, kind: "away", cause: "tab_hidden", startedAt: Date.now() - 4_000, endedAt: Date.now() - 1_000 }]);
  assert.deepEqual(e.counts[3], counts({ tabSwitches: 1, awayMs: 3_000 }));
  assert.deepEqual(e.totals, counts({ tabSwitches: 4, windowBlurs: 1, fullscreenExits: 1, awayMs: 25_000, cameraInterruptions: 1 }),
    "the on-screen totals add Stages 2, 3 and 4 together");
  const stage3Status = await send(one.key, "/proctoring/status?stage=3");
  assert.deepEqual(stage3Status.totals, e.totals, "totals survive a refresh in a later stage");
  e = await events(one.key, [{ id: randomUUID(), stage: 4, attemptId: started3.attempt.id, kind: "away", startedAt: Date.now() }]);
  assert.deepEqual(e.counts, {}, "no Stage 4 attempt yet");
  assert.ok(await stage2(two.key, "B", false));

  // ---- proctoring does not touch assessment records
  const a2 = await store.attempts().findOne({ _id: attempt2 });
  assert.equal(Object.keys(a2).some((k) => /proctor|tab|camera/i.test(k)), false);

  // ---- administrators only
  assert.equal((await send(randomUUID(), "/admin/proctoring/" + one.studentId, "POST", {})).http, 403);
  assert.equal((await send(one.key, "/admin/proctoring/" + one.studentId, "POST", {}, one.key)).http, 403, "a student key is not an admin key");
  const details = await admin("/proctoring/" + one.studentId);
  assert.equal(details.http, 200);
  const s2 = details.stages.find((s) => s.stage === 2);
  assert.deepEqual(s2.counts, counts({ tabSwitches: 3, windowBlurs: 1, fullscreenExits: 1, awayMs: 22_000, cameraInterruptions: 1 }));
  assert.equal(s2.cameraOffMs, 10_000);
  assert.ok(s2.consentAt);
  assert.equal(details.stages.find((s) => s.stage === 3).consentAt, null);
  assert.deepEqual(details.totals, { ...counts({ tabSwitches: 4, windowBlurs: 1, fullscreenExits: 1, awayMs: 25_000, cameraInterruptions: 1 }), cameraOffMs: 10_000 });
  assert.ok(details.activity.some((a) => a.kind === "fullscreen"));
  assert.ok(details.activity.some((a) => a.kind === "reload") && details.activity.some((a) => a.kind === "consent"));
  assert.ok(details.activity.every((a, i, all) => i === 0 || all[i - 1].at <= a.at), "activity is in time order");
  assert.equal((await admin("/proctoring/not-a-student")).http, 404);

  // ---- retention
  process.env.PROCTORING_LOG_RETENTION_DAYS = "30";
  await proctoring.proctoringEvents().updateOne({ _id: one.studentId + ":" + skewed }, { $set: { receivedAt: Date.now() - 31 * 86_400_000 } });
  await proctoring.sweepProctoring();
  assert.equal(await proctoring.proctoringEvents().countDocuments({ _id: one.studentId + ":" + skewed }), 0, "old activity logs expire");
  assert.equal((await admin("/proctoring/" + one.studentId)).totals.tabSwitches, 3);
  process.env.PROCTORING_LOG_RETENTION_DAYS = "0";
  assert.equal((await send(one.key, "/proctoring/status?stage=2")).http, 503, "invalid settings fail closed");
  delete process.env.PROCTORING_LOG_RETENTION_DAYS;

  // ---- authorised deletion with audit trail
  assert.equal((await admin("/proctoring/" + one.studentId + "/delete", { confirm: "yes" })).http, 422);
  const deleted = await admin("/proctoring/" + one.studentId + "/delete", { confirm: "DELETE" });
  assert.equal(deleted.http, 200);
  assert.equal(deleted.events, 7);
  assert.equal(deleted.proctoring.totals.tabSwitches, 0);
  assert.equal(deleted.proctoring.deletions.length, 1);
  assert.equal(await proctoring.proctoringEvents().countDocuments({ studentId: two.studentId }), 0);
  assert.equal(await m.connection.db.collection("proctoringAudit").countDocuments({ studentId: one.studentId }), 1);
  assert.equal((await m.connection.db.listCollections({ name: /proctoringVideo/ }).toArray()).length, 0, "no video storage exists");
});
