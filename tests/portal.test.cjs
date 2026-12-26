// BeyondSure admin portal: administrator sign-in, one-time passwords, roles, candidate list and profile, dashboard,
// retry approvals, permanent deletion and the activity log. Needs a disposable MongoDB replica set and the private
// banks and scoring configuration. Synthetic data only.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const m = require("mongoose");

const needed = ["backend/private/bank.json", "backend/private/stage3.json", "backend/private/stage4-bank-r3.json",
  "backend/private/scoring/bfsi-scoring-config-r3.json"];
const skip = !process.env.TEST_MONGODB_URI || !needed.every((f) => fs.existsSync(f));

test("Admin portal: sign-in, roles, candidates, retries, deletion and audit", { skip }, async (t) => {
  const { fixtures } = require("./fixtures.cjs");
  const store = require("../backend/dist/assessment/store");
  const { Student } = require("../backend/dist/student");
  const { createApp } = require("../backend/dist/app");
  const { configure } = require("../backend/dist/eligibility");
  const { seedStage3 } = require("../backend/dist/stage3/bank");
  const s3 = require("../backend/dist/stage3/store");
  const s4 = require("../backend/dist/stage4/store");
  const { initReports, finalReports } = require("../backend/dist/scoring/report");
  const codesStore = require("../backend/dist/access/codes");
  const auth = require("../backend/dist/admin/auth");

  const dbName = "bfsi_portal_test_" + randomUUID().replaceAll("-", "");
  process.env.ASSESSMENT_COHORT = "unit-" + dbName;
  const serviceKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = serviceKey;
  process.env.TESTING_MODE = "true";
  delete process.env.TESTER_KEYS;
  delete process.env.STAGE4_INTERNAL_ACCESS_KEY;
  await m.connect(process.env.TEST_MONGODB_URI, { dbName, serverSelectionTimeoutMS: 3000 });
  t.after(async () => {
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
  await auth.initAdminAuth();
  const server = await new Promise((resolve) => {
    const s = createApp(configure(), []).listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
  const fx = fixtures(api, serviceKey);
  const { send, stage1, stage2, stage3, stage4 } = fx;
  const call = async (path, body = {}, token) => {
    const r = await fetch(api + path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(body),
    });
    const json = await r.json();
    return Array.isArray(json) ? Object.assign(json, { http: r.status }) : { ...json, http: r.status };
  };
  const login = (email, password) => call("/admin/auth/login", { email, password });

  // ================================================================ Sign-in and one-time passwords
  const created = await auth.createAdmin({ email: "Owner@Example.test", name: "Portal Owner", role: "super_admin" }, "test");
  assert.match(created.password, /^[A-Za-z0-9]{4}(-[A-Za-z0-9]{4}){3}$/);
  const stored = await auth.adminUsers().findOne({ email: "owner@example.test" });
  assert.ok(stored.passwordHash.startsWith("scrypt$") && !stored.passwordHash.includes(created.password), "one-way hash only");
  assert.equal((await login("owner@example.test", "wrong-password-1")).http, 401);
  let session = await login("OWNER@example.test", created.password);
  assert.equal(session.http, 200);
  assert.equal(session.admin.mustChangePassword, true);
  let owner = session.token;
  const blocked = await call("/admin/portal/dashboard", {}, owner);
  assert.equal(blocked.http, 403, "the one-time password must be changed first");
  assert.match(blocked.message, /one-time password/);
  assert.equal((await call("/admin/auth/password", { current: created.password, next: "short" }, owner)).http, 422);
  assert.equal((await call("/admin/auth/password", { current: "not-it", next: "Better-pass-2026" }, owner)).http, 401);
  const changed = await call("/admin/auth/password", { current: created.password, next: "Better-pass-2026" }, owner);
  assert.equal(changed.http, 200);
  assert.equal(changed.mustChangePassword, false);
  assert.equal((await call("/admin/portal/dashboard", {}, owner)).http, 200, "the current session continues");
  assert.equal((await login("owner@example.test", created.password)).http, 401, "the one-time password no longer works");
  assert.equal((await call("/admin/synthetic-candidates")).http, 401);
  const qa = await call("/admin/synthetic-candidates", {}, owner);
  assert.equal(qa.http, 200);
  if (qa.snapshot) {
    assert.ok(qa.snapshot.rows.every(row => row.id.startsWith("BFSI-QA-") && row.parameters.length === 20 && row.categories.length === 5));
  }
  assert.equal((await call("/admin/candidates", {}, owner)).total, 0, "QA snapshots never enter the real list");
  assert.equal((await call("/admin/candidates/BFSI-QA-014")).http, 401);
  if (fs.existsSync("backend/private/qa-profiles.json")) {
    const testRows = await call("/admin/candidates", { includeTests: true, pageSize: 100 }, owner);
    const dashboard = await call("/admin/portal/dashboard", { includeTests: true }, owner);
    const expected = JSON.parse(fs.readFileSync("backend/private/qa-profiles.json", "utf8"));
    assert.equal(testRows.total, expected.length);
    assert.equal(dashboard.testCount, expected.length);
    assert.equal(dashboard.metrics.classified, expected.length);
    assert.deepEqual(dashboard.recent, testRows.rows);
    for (const row of testRows.rows) {
      assert.equal(row.testStudent, true);
      const detail = await call("/admin/candidates/" + row.studentId, {}, owner);
      const source = expected.find(d => d.row.studentId === row.studentId);
      assert.equal(detail.http, 200);
      assert.deepEqual(detail.stage2, source.stage2);
      assert.deepEqual(detail.stage3, source.stage3);
      assert.deepEqual(detail.stage4, source.stage4);
      assert.deepEqual(detail.report, source.report);
      assert.equal(detail.report.combined.display, row.combined);
      assert.equal(detail.report.parameters.length + 1, 20);
    }
    const id = testRows.rows[0].studentId;
    assert.equal((await call("/admin/candidates", { includeTests: true, q: id }, owner)).total, 1);
    assert.equal((await call("/admin/candidates/" + id + "/email-results", {}, owner)).http, 404);
    assert.equal((await call("/admin/portal/dashboard", {}, owner)).metrics.registered, 0);
  }
  // Lockout after five failures (checked on the sign-in function, so the per-minute rate limit is not reached).
  const locked = await auth.createAdmin({ email: "locked@example.test", name: "Locked", role: "admin" }, "test");
  for (let i = 0; i < 5; i++) await assert.rejects(() => auth.signIn("locked@example.test", "wrong-" + i), { status: 401 });
  await assert.rejects(() => auth.signIn("locked@example.test", locked.password), { status: 429 });
  // Unauthenticated, wrong token and student key: refused.
  assert.equal((await call("/admin/portal/dashboard", {})).http, 401);
  assert.equal((await call("/admin/portal/dashboard", {}, randomUUID())).http, 401);
  assert.equal((await call("/admin/auth/me", {}, owner)).email, "owner@example.test");

  // ================================================================ Administrator management and roles
  const made = await call("/admin/users/create", { email: "evaluator@example.test", name: "Eva Luator", role: "evaluator" }, owner);
  assert.equal(made.http, 200);
  assert.equal((await call("/admin/users/create", { email: "evaluator@example.test", name: "Dup", role: "admin" }, owner)).http, 409);
  let evaluator = (await login("evaluator@example.test", made.oneTimePassword)).token;
  assert.equal((await call("/admin/auth/password", { current: made.oneTimePassword, next: "Evaluator-pass-1" }, evaluator)).http, 200);
  assert.equal((await call("/admin/stage3/queue", {}, evaluator)).http, 200);
  for (const path of ["/admin/codes", "/admin/users", "/admin/export", "/admin/codes/generate"])
    assert.equal((await call(path, { stage: 2, setId: "A" }, evaluator)).http, 403, path + " is not for evaluators");
  const ownerRow = made.users.find((u) => u.email === "owner@example.test");
  const evaluatorRow = made.users.find((u) => u.email === "evaluator@example.test");
  assert.equal("passwordHash" in evaluatorRow, false);
  assert.equal((await call(`/admin/users/${ownerRow.id}/update`, { disabled: true }, owner)).http, 409, "cannot disable yourself");
  assert.equal((await call(`/admin/users/${ownerRow.id}/update`, { role: "admin" }, owner)).http, 409, "cannot demote yourself");
  // Testing aids follow the role: a Super Admin's session works as a tester key, an evaluator's does not.
  const settings = async (token) => (await fetch(api + "/prototype/settings", { headers: { "Tester-Key": token } })).json();
  assert.equal((await settings(owner)).tester, true);
  assert.equal((await settings(evaluator)).tester, false);
  const reset = await call(`/admin/users/${evaluatorRow.id}/reset-password`, {}, owner);
  assert.equal(reset.http, 200);
  assert.equal((await call("/admin/stage3/queue", {}, evaluator)).http, 401, "a reset ends existing sessions");
  evaluator = (await login("evaluator@example.test", reset.oneTimePassword)).token;
  await call("/admin/auth/password", { current: reset.oneTimePassword, next: "Evaluator-pass-2" }, evaluator);
  // A second Super Admin can be demoted; the last active one cannot.
  const second = await call("/admin/users/create", { email: "second@example.test", name: "Second", role: "super_admin" }, owner);
  const secondId = second.users.find((u) => u.email === "second@example.test").id;
  assert.equal((await call(`/admin/users/${secondId}/update`, { disabled: true }, owner)).http, 200);
  // (Checked on the sign-in function: the endpoint's 10-per-minute limit has been used up by now, as intended.)
  await assert.rejects(() => auth.signIn("second@example.test", second.oneTimePassword), { status: 403 });
  assert.equal((await login("owner@example.test", "Better-pass-2026")).http, 429, "sign-in is rate limited");

  // ================================================================ Candidates, profile and dashboard
  const one = await stage1("Fictional Candidate One");
  await stage2(one.key, "A", true);
  const written1 = await stage3(one.key, "B");
  await stage4(one, true);
  let dash = await call("/admin/portal/dashboard", {}, owner);
  assert.equal(dash.metrics.registered, 1);
  assert.equal(dash.metrics.pendingStage3, 1);
  assert.equal(dash.progress.stage4, 1);
  // AI is off in this test, so the attempt waits; a signed-in evaluator can mark it manually, under their own name.
  const view = await call("/admin/stage3/" + written1, {}, evaluator);
  assert.equal(view.ai.status, "off");
  assert.equal((await send(one.key, "/results")).marking, "delayed", "the student is told the team will get back to them");
  assert.equal((await call("/admin/stage3/" + written1 + "/ai-retry", {}, evaluator)).http, 503, "no Claude key configured");
  const evaluated = await call("/admin/stage3/" + written1 + "/evaluate", {
    evaluator: "Someone else",
    lines: view.cases.map((c) => ({ questionId: c.id, approachIndex: c.approaches.find((a) => a.tier === "T1").index, levels: [4, 4, 4, 4, 4] })),
  }, evaluator);
  assert.equal(evaluated.http, 200);
  assert.equal(evaluated.evaluatedBy, "Eva Luator (evaluator@example.test)", "the evaluator cannot be impersonated");
  assert.equal(await finalReports().countDocuments(), 1);
  dash = await call("/admin/portal/dashboard", {}, owner);
  assert.equal(dash.metrics.classified, 1);
  assert.equal(dash.metrics.pendingStage3, 0);
  assert.equal(Object.values(dash.quadrants).reduce((a, b) => a + b, 0) + dash.queues.insufficient, 1);
  const page = await call("/admin/candidates", { status: "completed" }, evaluator);
  assert.equal(page.total, 1);
  const row = page.rows[0];
  assert.equal(row.studentId, one.studentId);
  assert.match(row.displayId, /^BS-[0-9A-F]{8}$/);
  assert.ok(row.combined && row.stages.stage3 === "evaluated");
  assert.equal(row.tabSwitches, 0);
  // Final-score sort is accepted in both directions; anything else is refused.
  for (const sort of ["score_asc", "score_desc"]) {
    const sorted = await call("/admin/candidates", { sort }, owner);
    assert.deepEqual(sorted.rows.map(r => r.studentId), [one.studentId]);
  }
  assert.equal((await call("/admin/candidates", { sort: "name" }, owner)).http, 422);
  assert.equal(row.fullscreenExits, 0);
  assert.equal((await call("/admin/candidates", { q: row.displayId.toLowerCase() }, owner)).total, 1, "search by student ID");
  assert.equal((await call("/admin/candidates", { q: "nobody-matches" }, owner)).total, 0);
  assert.equal((await call("/admin/candidates", { status: "bogus" }, owner)).http, 422);
  const detail = await call("/admin/candidates/" + one.studentId, {}, owner);
  assert.equal(detail.sets.stage2, "A");
  assert.equal(detail.sets.stage3, "B");
  assert.equal(detail.report.parameters.length, 19);
  assert.equal(detail.report.categories.length, 5);
  assert.equal(detail.stage2.details.length, 50);
  assert.equal(detail.stage4.length, 93);
  assert.equal(detail.registration["Full name"], "Fictional Candidate One");
  assert.ok(detail.activity.some((a) => a.action === "stage3.evaluated"));
  // Students never reach the portal data, and their results stay radar-only.
  assert.equal((await send(one.key, "/admin/candidates", "POST", {})).http, 401);
  const results = await send(one.key, "/results");
  assert.equal(results.parameters.length, 20);
  for (const hidden of ["categories", "combined", "classification", "quadrant"]) assert.equal(hidden in results, false);

  // ================================================================ Retry requests
  const two = await stage1("Fictional Candidate Two");
  const firstAttempt = await stage2(two.key, "C", false);
  assert.equal((await send(two.key, "/retry", "POST", { stage: 3, reason: "internet", approximateTime: "", details: "" })).http, 409,
    "nothing to retry before a stage starts");
  assert.equal((await send(two.key, "/retry", "POST", { stage: 2, reason: "invented" })).http, 422);
  const requested = await send(two.key, "/retry", "POST", { stage: 2, reason: "internet", approximateTime: "10:40", details: "Wi-Fi dropped" });
  assert.equal(requested.http, 201);
  assert.equal(requested.status, "pending");
  assert.equal((await send(two.key, "/retry", "POST", { stage: 2, reason: "internet", approximateTime: "", details: "" })).http, 409,
    "one open request per stage");
  assert.equal((await send(two.key, "/stage2/exam/start", "POST", {})).http, 200, "the submitted attempt is shown, not restarted");
  let retries = await call("/admin/retries", { status: "pending" }, owner);
  assert.equal(retries.length, 1);
  assert.equal(retries[0].previousAttempt.attemptId, firstAttempt);
  assert.equal((await call(`/admin/retries/${retries[0].id}/approve`, {}, evaluator)).http, 403, "evaluators cannot decide retries");
  assert.equal((await call(`/admin/retries/${retries[0].id}/approve`, { note: "Network outage confirmed" }, owner)).http, 200);
  assert.equal((await call(`/admin/retries/${retries[0].id}/reject`, {}, owner)).http, 409, "decided once");
  assert.equal(await store.attempts().countDocuments({ _id: firstAttempt }), 0);
  assert.equal(await m.connection.db.collection("archivedAttempts").countDocuments({ studentId: two.studentId, stage: 2 }), 1,
    "the original attempt is kept for audit");
  assert.equal((await send(two.key, "/retry")).find((r) => r.stage === 2).status, "approved");
  const restarted = await send(two.key, "/stage2/exam/start", "POST", {});
  assert.equal(restarted.http, 200, "an approved retry starts without a code");
  assert.equal(restarted.attempt.id, firstAttempt, "same attempt ID keeps later stages linked");
  assert.equal("setId" in restarted.attempt, false, "the set stays hidden from the student");
  assert.ok(["A", "B"].includes((await store.attempts().findOne({ _id: firstAttempt })).setId), "a retry uses a different question set");
  assert.equal((await send(two.key, "/retry")).find((r) => r.stage === 2).status, "used");
  assert.equal((await send(two.key, "/stage2/exam/start", "POST", {})).attempt.id, firstAttempt, "resumes, no second retry");
  // A rejected request leaves the stage closed.
  const three = await stage1("Fictional Candidate Three");
  await stage2(three.key, "B", false);
  await send(three.key, "/retry", "POST", { stage: 2, reason: "camera", approximateTime: "", details: "" });
  retries = await call("/admin/retries", { status: "pending" }, owner);
  assert.equal((await call(`/admin/retries/${retries[0].id}/reject`, { note: "No fault found" }, owner)).http, 200);
  assert.equal((await send(three.key, "/retry")).find((r) => r.stage === 2).status, "rejected");
  const threeAttempt = await store.attempts().findOne({ studentId: three.studentId });
  assert.equal(threeAttempt.status, "submitted", "rejection keeps the original attempt");

  // ================================================================ Permanent deletion
  const twoId = "BS-" + two.studentId.slice(-8).toUpperCase();
  assert.equal((await call(`/admin/candidates/${two.studentId}/delete-responses`, { confirm: twoId, scope: 2 }, evaluator)).http, 403);
  assert.equal((await call(`/admin/candidates/${two.studentId}/delete-responses`, { confirm: "BS-WRONG000", scope: 2 }, owner)).http, 422);
  const deleted = await call(`/admin/candidates/${two.studentId}/delete-responses`, { confirm: twoId.toLowerCase(), scope: 2 }, owner);
  assert.equal(deleted.http, 200);
  assert.equal(deleted.removed.stage2Attempts, 1);
  assert.equal(await store.attempts().countDocuments({ studentId: two.studentId }), 0);
  assert.equal(await m.connection.db.collection("archivedAttempts").countDocuments({ studentId: two.studentId }), 0);
  assert.ok(await Student.exists({ _id: two.studentId }), "response-only deletion keeps the registration");
  const oneId = "BS-" + one.studentId.slice(-8).toUpperCase();
  const removed = await call(`/admin/candidates/${one.studentId}/remove`, { confirm: oneId }, owner);
  assert.equal(removed.http, 200);
  assert.equal(await Student.exists({ _id: one.studentId }), null);
  assert.equal(await finalReports().countDocuments({ studentId: one.studentId }), 0);
  assert.equal(await s3.written().countDocuments({ studentId: one.studentId }), 0);
  assert.equal(await s4.stage4Attempts().countDocuments({ studentId: one.studentId }), 0);
  assert.equal(await Student.exists({ _id: three.studentId }) !== null, true, "other candidates untouched");
  assert.equal((await call("/admin/candidates/" + one.studentId, {}, owner)).http, 404);
  dash = await call("/admin/portal/dashboard", {}, owner);
  assert.equal(dash.metrics.registered, 2);
  assert.equal(dash.metrics.classified, 0);
  const markers = await m.connection.db.collection("deletionAuditMarkers").find({}).toArray();
  assert.deepEqual(markers.map((x) => x.action).sort(), ["candidate.removed", "responses.deleted"]);
  assert.ok(markers.every((x) => x.outcome === "success" && x.adminEmail === "owner@example.test"));
  assert.equal(JSON.stringify(markers).includes("structured answer"), false, "markers hold no answers");

  // ================================================================ Activity log and sign-out
  const log = await call("/admin/audit", {}, owner);
  const actions = new Set(log.map((x) => x.action));
  for (const a of ["admin.signed_in", "admin.sign_in_failed", "admin.password_changed", "admin.created", "admin.password_reset",
    "admin.updated", "stage3.evaluated", "retry.approved", "retry.rejected", "responses.deleted", "candidate.removed"])
    assert.ok(actions.has(a), "audit has " + a);
  assert.equal(JSON.stringify(log).includes("Better-pass-2026"), false, "no passwords in the log");
  assert.equal((await call("/admin/auth/logout", {}, owner)).http, 200);
  assert.equal((await call("/admin/portal/dashboard", {}, owner)).http, 401);
  owner = undefined;
});
