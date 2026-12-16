const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const { createApp } = require("../backend/dist/app");
const { configure } = require("../backend/dist/eligibility");
const { Student } = require("../backend/dist/student");
const uri = process.env.TEST_MONGODB_URI;
test(
  "MongoDB persistence, replay, ownership, corrections and service failures",
  { skip: !uri },
  async (t) => {
    // A separate, randomly named database avoids touching demonstration records.
    await mongoose.connect(uri, {
      dbName: "bfsi_test_" + randomUUID().replaceAll("-", ""),
      serverSelectionTimeoutMS: 3000,
    });
    t.after(async () => {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    });
    await Student.init();
    const app = createApp(
      configure(
        "academic",
        JSON.stringify({ version: "test-only", class10Percentage: 75 }),
      ),
      ["http://localhost:5173"],
    );
    const server = await new Promise((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
    const key = randomUUID(),
      body = {
        fullName: "Fictional Student",
        rollNumber: "000A",
        class10Percentage: 70,
        class12Percentage: 92,
        undergraduateCompleted: true, undergraduateCGPA:8, undergraduateCGPAScale:10,
        mbaCompleted: false,
        dateOfBirth: "2004-06-15", gender: "male", email: "integration@example.com", mobile: "9876543210",
        city: "Mumbai", state: "Maharashtra", institution: "Fictional College", degree: "BBA",
        specialisation: "Finance", graduationYear: 2026, currentStatus: "student",
      };
    const post = (data, token = key) =>
      fetch(api + "/stage1/submit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": token,
        },
        body: JSON.stringify(data),
      });
    assert.equal((await fetch(api + "/health")).status, 200);
    assert.equal((await post({ ...body, fullName: { $gt: "" } })).status, 422);
    const replies = await Promise.all([post(body), post(body)]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 201]);
    const first = await replies[0].json();
    assert.equal(first.canProceedToStage2, true);
    assert.equal(first.eligibilityReasons.length, 0);
    assert.equal("discount" in first, false);
    assert.equal(await Student.countDocuments(), 1);
    assert.equal((await Student.findById(first.studentId)).rollNumber, "000A");
    assert.equal(
      (await post({ ...body, fullName: "Different Student" }, randomUUID()))
        .status,
      409,
    );
    assert.equal((await post({ ...body, class10Percentage: 80 })).status, 409);
    assert.equal((await post(body)).status, 200);
    assert.equal((await Student.findById(first.studentId)).academicQualifications.class11Percentage, undefined);
    const reviewKeys = [randomUUID(), randomUUID()];
    process.env.STAGE4_REVIEW_KEYS = reviewKeys.join(",");
    // The developer enrollment review is gone; administrators read registrations through the admin API.
    assert.equal((await fetch(api + "/stage1/review", { method: "POST", headers: { "Stage4-Review-Key": reviewKeys[0] } })).status, 404);
    const record = (key) => fetch(api + "/admin/students/" + first.studentId, { method: "POST",
      headers: { "Stage4-Review-Key": key, "Content-Type": "application/json" }, body: "{}" });
    assert.equal((await record("incorrect")).status, 401);
    for (const key of reviewKeys) {
      const authorized = await record(key);
      assert.equal(authorized.status, 200);
      const student = await authorized.json();
      assert.equal(student.academic.class10, 70);
      assert.equal("discount" in student, false, "no Stage 1 discount calculation");
    }
    assert.equal((await fetch(api + "/students")).status, 404);
    const prototype = await new Promise((resolve) => {
      const s = createApp(configure(), [], 0, true).listen(0, "127.0.0.1", () => resolve(s));
    });
    t.after(() => new Promise((resolve) => prototype.close(resolve)));
    const previewApi = "http://127.0.0.1:" + prototype.address().port + "/api/v1";
    const guest = randomUUID();
    const testerKey = randomUUID();
    const device = randomUUID();
    const preview = (path, method = "GET", body, tester = true) => fetch(previewApi + path, {
      method,
      headers: { "Idempotency-Key": guest, "Device-Token": device, "Content-Type": "application/json",
        ...(tester ? { "Tester-Key": testerKey } : {}) },
      body: body && JSON.stringify(body),
    });
    // Testing aids are off unless TESTING_MODE=true AND the request carries a configured tester key.
    delete process.env.TESTING_MODE;
    process.env.TESTER_KEYS = testerKey;
    assert.deepEqual(await (await preview("/prototype/settings")).json(),
      { testingMode: false, tester: false, autofill: false, randomFill: false, directStageAccess: true });
    process.env.TESTING_MODE = "true";
    t.after(() => { delete process.env.TESTING_MODE; delete process.env.TESTER_KEYS; });
    assert.equal((await preview("/stage4/session")).status, 403);
    const sessions = await Promise.all(Array.from({ length: 2 }, () =>
      preview("/prototype/session", "POST"),
    ));
    for (const session of sessions) {
      assert.equal(session.status, 200);
      assert.deepEqual(await session.json(), { enabled: true });
    }
    assert.equal(await Student.countDocuments({ prototypeSession: true }), 1);
    for (const path of ["/stage2/exam/session", "/stage3/session", "/stage4/session"]) {
      assert.equal((await preview(path)).status, 200);
      const gated = await fetch(api + path, { headers: { "Idempotency-Key": guest } });
      assert.equal(gated.status, 403);
    }
    const stage4 = await preview("/stage4/start", "POST", { consent: true });
    assert.equal(stage4.status, 200);
    const started = (await stage4.json()).attempt;
    assert.equal(started.questions.length, 60);
    assert.deepEqual(await (await preview("/prototype/settings")).json(),
      { testingMode: true, tester: true, autofill: true, randomFill: false, directStageAccess: true });
    assert.deepEqual(await (await preview("/prototype/settings", "GET", undefined, false)).json(),
      { testingMode: true, tester: false, autofill: false, randomFill: false, directStageAccess: true });
    assert.equal((await fetch(previewApi + "/prototype/settings", { headers: { "Tester-Key": "wrong" } }).then(r => r.json())).tester, false);
    assert.equal((await preview("/stage4/autofill", "POST", { revision: started.revision }, false)).status, 403,
      "students without a tester key cannot autofill");
    const manual = started.questions[0].options[1].id;
    const edited = await (await preview("/stage4/session", "PATCH", {
      revision: started.revision, index: 0, optionId: manual, activeMs: null,
    })).json();
    const filled = await (await preview("/stage4/autofill", "POST", { revision: edited.attempt.revision })).json();
    assert.equal(filled.attempt.progress, 93);
    assert.equal(filled.attempt.answers[started.questions[0].id], manual);
    assert.equal(filled.attempt.expiresAt, started.expiresAt);
    assert.equal(filled.attempt.submittedAt, undefined);
    assert.equal((await preview("/stage4/autofill", "POST", { revision: started.revision })).status, 409);

    if (require("node:fs").existsSync("backend/private/bank.json")) {
      await require("../backend/dist/assessment/store").seed();
      assert.equal((await preview("/stage2/exam/start", "POST", { setId: "A" }, false)).status, 403, "only testers may skip the code");
      const exam = (await (await preview("/stage2/exam/start", "POST", { setId: "A" })).json()).attempt;
      assert.ok(exam.questions.some(q => q.hint), "testers see answers");
      const student = (await (await preview("/stage2/exam/session", "GET", undefined, false)).json()).attempt;
      assert.equal(student.showAnswers, false);
      assert.equal(student.questions.some(q => q.hint), false, "answers are never sent without a tester key");
      const path = "/stage2/exam/" + exam.id;
      const answer = exam.questions[0].options[1]?.id ?? "123";
      const response = { answer, eliminated: [], marked: true };
      const saved = (await (await preview(path, "PATCH", {
        action: "save", revision: exam.revision, id: exam.questions[0].id, response,
      })).json()).attempt;
      const all = (await (await preview(path, "PATCH", { action: "autofill", revision: saved.revision })).json()).attempt;
      assert.equal(Object.values(all.responses).filter(r => r.answer).length, 50);
      assert.deepEqual(all.responses[exam.questions[0].id], response);
    }
    if (require("node:fs").existsSync("backend/private/stage3.json")) {
      await require("../backend/dist/stage3/bank").seedStage3();
      const written = (await (await preview("/stage3/start", "POST", { setId: "A" })).json()).attempt;
      assert.ok(written.questions[0].reference, "testers see expected Stage 3 answers");
      const plain = (await (await preview("/stage3/session", "GET", undefined, false)).json()).attempt;
      assert.equal(plain.questions.some(q => q.reference), false, "expected answers are never sent without a tester key");
      const path = "/stage3/" + written.id;
      const saved = (await (await preview(path, "PATCH", {
        action: "save", revision: written.revision, id: written.questions[0].id, text: "My answer", marked: true,
      })).json()).attempt;
      const all = (await (await preview(path, "PATCH", { action: "autofill", revision: saved.revision })).json()).attempt;
      assert.equal(Object.values(all.responses).filter(r => r.words > 0).length, 3);
      assert.deepEqual(all.responses[written.questions[0].id], saved.responses[written.questions[0].id]);
    }
  },
);
test("Database connection failure exits cleanly without logging connection details", () => {
  const run = spawnSync(process.execPath, ["backend/dist/server.js"], {
    encoding: "utf8",
    env: {
      ...process.env,
      MONGODB_URI: "mongodb://127.0.0.1:1/no_database",
      FRONTEND_URL: "http://localhost:5173",
      ELIGIBILITY_MODE: "prototype",
    },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Startup failed/);
  assert.doesNotMatch(run.stderr, /mongodb:/);
});
