// End-to-end: four stages → Stage 3 manual level evaluation → automatic final report → admin dashboard quadrants.
// Needs a disposable MongoDB replica set (TEST_MONGODB_URI) and the private banks and scoring configuration.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const m = require("mongoose");

const needed = ["backend/private/bank.json", "backend/private/stage3.json", "backend/private/stage4-bank-r3.json",
  "backend/private/scoring/bfsi-scoring-config-r3.json"];
const skip = !process.env.TEST_MONGODB_URI || !needed.every((f) => fs.existsSync(f));

test("Automatic final report after Stage 3 evaluation, admin evaluation interface API and dashboard quadrants", { skip }, async (t) => {
  const { fixtures } = require("./fixtures.cjs");
  const store = require("../backend/dist/assessment/store");
  const { Student } = require("../backend/dist/student");
  const { createApp } = require("../backend/dist/app");
  const { configure } = require("../backend/dist/eligibility");
  const { seedStage3 } = require("../backend/dist/stage3/bank");
  const s3 = require("../backend/dist/stage3/store");
  const s4 = require("../backend/dist/stage4/store");
  const { initReports, finalReports } = require("../backend/dist/scoring/report");

  const dbName = "bfsi_report_test_" + randomUUID().replaceAll("-", "");
  process.env.ASSESSMENT_COHORT = "unit-" + dbName;
  const adminKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = adminKey;
  process.env.SHOW_PROTOTYPE_ANSWERS = "false";
  delete process.env.STAGE4_INTERNAL_ACCESS_KEY;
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
  const { send, admin, stage1, stage2, stage3, stage4 } = fixtures(api, adminKey);

  // ---- access control
  assert.equal((await send(randomUUID(), "/admin/dashboard", "POST", {})).http, 401);
  assert.equal((await send(randomUUID(), "/admin/dashboard", "POST", {}, randomUUID())).http, 401);

  // ---- student 1: strong profile on Set A / Stage 3 Set B
  const one = await stage1("Fictional Student One");
  const emptyDash = await admin("/dashboard");
  assert.equal(emptyDash.students.length, 0);
  await stage2(one.key, "A", true);
  let dash = await admin("/dashboard");
  assert.equal(dash.counts.IN_PROGRESS, 1);
  assert.equal((await admin("/reports/" + one.studentId)).http, 409);
  const written1 = await stage3(one.key, "B");
  const s4one = await stage4(one, true);
  assert.equal(s4one.bankVersion.startsWith("stage4-r3-"), true);
  const studentDoc = await Student.findById(one.studentId).lean();
  assert.equal(studentDoc.screening.stage4.bankVersion, s4one.bankVersion);
  assert.equal("webinarEligibility" in (studentDoc.screening.stage4 ?? {}), false);

  // Stage 4 finished but Stage 3 not evaluated: no report.
  dash = await admin("/dashboard");
  assert.equal(dash.counts.AWAITING_STAGE3_EVALUATION, 1);
  const pendingReport = await admin("/reports/" + one.studentId);
  assert.equal(pendingReport.http, 409);
  assert.match(pendingReport.error ?? pendingReport.message ?? "", /Stage 3/);
  assert.equal(await finalReports().countDocuments(), 0);

  // ---- admin evaluation interface data
  const queue = await admin("/stage3/queue");
  const item = queue.find((q) => q.attemptId === written1);
  assert.equal(item.status, "pending");
  const view = await admin("/stage3/" + written1);
  assert.equal(view.cases.length, 3);
  for (const c of view.cases) {
    assert.ok(c.response.startsWith("A structured answer"));
    assert.ok(c.reference.expected && c.reference.explanation !== undefined);
    assert.deepEqual(c.criteria.map((x) => x.weightPct), [30, 20, 20, 20, 10]);
    assert.ok(c.criteria.every((x) => x.anchors.length === 5));
    assert.ok(c.approaches.some((a) => a.tier === "T1" && a.ceilingPercent === "100"));
    assert.ok(c.approaches.every((a) => ["100", "80", "60", "30", "0"].includes(a.ceilingPercent)));
  }
  // Invalid submissions are rejected: typed marks, level 5, missing case.
  assert.equal((await admin("/stage3/" + written1 + "/evaluate", { lines: [{ questionId: view.cases[0].id, marks: [1, 1, 1, 1, 1] }] })).http, 422);
  assert.equal((await admin("/stage3/" + written1 + "/evaluate", {
    lines: view.cases.map((c) => ({ questionId: c.id, approachIndex: 0, levels: [5, 4, 4, 4, 4] })) })).http, 422);
  // Model approach, all criteria Excellent (Level 4) → automatic marks; the report is generated immediately.
  const evaluated = await admin("/stage3/" + written1 + "/evaluate", {
    evaluator: "Test evaluator",
    lines: view.cases.map((c) => ({ questionId: c.id, approachIndex: c.approaches.find((a) => a.tier === "T1").index, levels: [4, 4, 4, 4, 4] })),
  });
  assert.equal(evaluated.http, 200);
  assert.equal(evaluated.status, "evaluated");
  assert.equal(evaluated.score10.display, "10.00");
  assert.deepEqual(evaluated.cases.map((c) => c.saved.marks), view.cases.map((c) => c.marks + ".00"));
  assert.equal(await finalReports().countDocuments(), 1);

  const report = await admin("/reports/" + one.studentId);
  assert.equal(report.http, 200);
  assert.equal(report.parameters.length, 19);
  assert.equal(report.overallPersonality.id, "P04");
  assert.equal(report.categories.length, 5);
  assert.equal(report.traits.length, 6);
  assert.deepEqual(report.traits.filter((x) => x.descriptiveOnly).map((x) => x.code).sort(), ["E", "X"]);
  // Section A answered 4 (or reversed 2) on every item → every trait mean exactly 4.00 → 7.50 / 10.
  assert.ok(report.traits.every((x) => x.mean.display === "4.00" && x.score10.display === "7.50"));
  assert.ok(report.parameters.every((p) => p.score && /^\d+\.\d\d$/.test(p.score.display)));
  // Every displayed score is the exact value truncated to two decimals.
  const { Q } = require("../backend/dist/scoring/rational");
  for (const p of [...report.parameters, report.overallPersonality]) assert.equal(p.score.display, Q.of(p.score.exact).truncate(2));
  const combined = Q.of(report.combined.exact);
  assert.ok(combined.eq(report.categories.reduce((s, c) => s.add(Q.of(c.score.exact)), Q.of(0))));
  assert.equal(report.percentage.display, combined.mul(2).truncate(2));
  assert.ok(["PLUS_PLUS", "PLUS_MINUS", "MINUS_PLUS", "MINUS_MINUS"].includes(report.classification.status));
  assert.equal(report.confidence.band, "High");
  assert.match(report.disclaimer, /^Provisional prototype output\. Not an admission or employment decision/);
  assert.ok(report.evidenceLimitations.some((l) => l.includes("not the HEXACO-60")));
  assert.equal(typeof report.personalityDevelopmentCourse.recommended, "boolean");
  assert.equal(report.personalityDevelopmentCourse.recommended, Q.of(report.overallPersonality.score.exact).lt(7));
  assert.equal(JSON.stringify(report).includes("webinar"), false);
  assert.equal(JSON.stringify(report).includes("1500"), false);

  // Re-evaluation: history preserved, a new report version is generated and the earlier version is kept.
  const revise = (extra) => admin("/stage3/" + written1 + "/evaluate", {
    lines: view.cases.map((c) => ({ questionId: c.id, approachIndex: c.approaches.find((a) => a.tier === "T2")?.index ?? 0, levels: [2, 2, 2, 2, 2] })),
    ...extra,
  });
  assert.equal((await revise({ evaluator: "Second evaluator" })).http, 422, "changing an evaluation needs a reason");
  assert.equal((await revise({ reason: "Recheck" })).http, 422, "an evaluator name is required");
  const lower = await admin("/stage3/" + written1 + "/evaluate", {
    evaluator: "Second evaluator", reason: "Moderation: the risk analysis was weaker than first marked.",
    lines: view.cases.map((c) => ({ questionId: c.id, approachIndex: c.approaches.find((a) => a.tier === "T2")?.index ?? 0, levels: [2, 2, 2, 2, 2] })),
  });
  assert.equal(lower.http, 200);
  const storedWritten = await s3.written().findOne({ _id: written1 });
  assert.equal(storedWritten.evaluationHistory.length, 1);
  assert.equal(storedWritten.evaluationHistory[0].lines[0].levels.join(), "4,4,4,4,4");
  // Audit trail: who marked, when, with which key, the previous and revised levels and the reason.
  assert.equal(lower.history.length, 2);
  assert.deepEqual(lower.history.map((h) => [h.evaluator, h.action]), [["Test evaluator", "evaluated"], ["Second evaluator", "revised"]]);
  assert.equal(lower.history[1].reason, "Moderation: the risk analysis was weaker than first marked.");
  assert.equal(lower.history[1].previous[0].levels.join(), "4,4,4,4,4");
  assert.equal(lower.history[1].revised[0].levels.join(), "2,2,2,2,2");
  assert.match(lower.history[1].keyFingerprint, /^[0-9a-f]{12}$/);
  assert.equal(lower.evaluatedBy, "Second evaluator");
  assert.equal(await finalReports().countDocuments({ studentId: one.studentId }), 2);
  const second = await admin("/reports/" + one.studentId);
  assert.ok(Q.of(second.sources.stage3.score10.exact).lt(10));
  // Unchanged inputs reuse the stored report (deterministic, no duplicate generation).
  await admin("/reports/" + one.studentId);
  await admin("/dashboard");
  assert.equal(await finalReports().countDocuments({ studentId: one.studentId }), 2);

  // ---- student 2: blank Stage 2 → missing behavioural evidence → not classified, kept apart from the quadrants
  const two = await stage1("Fictional Student Two");
  await stage2(two.key, "C", false);
  const written2 = await stage3(two.key, "A");
  await stage4(two, false);
  const view2 = await admin("/stage3/" + written2);
  await admin("/stage3/" + written2 + "/evaluate", {
    evaluator: "Test evaluator",
    lines: view2.cases.map((c) => ({ questionId: c.id, approachIndex: 0, levels: [1, 1, 1, 1, 1] })),
  });
  const report2 = await admin("/reports/" + two.studentId);
  assert.equal(report2.classification.status, "NOT_CLASSIFIED_INSUFFICIENT");
  assert.ok(report2.parameters.some((p) => p.missing.includes("S2")));

  dash = await admin("/dashboard");
  assert.equal(dash.students.length, 2);
  assert.equal(dash.counts.NOT_CLASSIFIED_INSUFFICIENT, 1);
  const quadrantTotal = ["PLUS_PLUS", "PLUS_MINUS", "MINUS_PLUS", "MINUS_MINUS"].reduce((s, k) => s + dash.counts[k], 0);
  assert.equal(quadrantTotal, 1);
  const row = dash.students.find((s) => s.studentId === one.studentId);
  assert.equal(row.reportAvailable, true);
  assert.equal(row.status, second.classification.status);
  assert.equal(row.combined, second.combined.display);
});
