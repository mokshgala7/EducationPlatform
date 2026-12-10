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
    const enrollmentReview = (key) => fetch(api + "/stage1/review", { method: "POST",
      headers: { "Stage4-Review-Key": key, "Content-Type": "application/json" }, body: "{}" });
    assert.equal((await enrollmentReview("incorrect")).status, 403);
    for (const key of reviewKeys) {
      const authorized = await enrollmentReview(key);
      assert.equal(authorized.status, 200);
      const [student] = (await authorized.json()).students;
      assert.equal(student.class10, 70);
      assert.equal(student.discount.graduationPercentage, 80);
      assert.equal(student.discount.finalFee, 140000);
    }
    assert.equal((await fetch(api + "/students")).status, 404);
    const prototype = await new Promise((resolve) => {
      const s = createApp(configure(), [], 0, true).listen(0, "127.0.0.1", () => resolve(s));
    });
    t.after(() => new Promise((resolve) => prototype.close(resolve)));
    const previewApi = "http://127.0.0.1:" + prototype.address().port + "/api/v1";
    const guest = randomUUID();
    const preview = (path, method = "GET", body) => fetch(previewApi + path, {
      method,
      headers: { "Idempotency-Key": guest, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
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
    assert.equal((await stage4.json()).attempt.questions.length, 60);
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
