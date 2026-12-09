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
        class11Percentage: 81,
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
    assert.equal(first.academicEligibility, "ineligible");
    assert.equal(first.eligibilityReasons.length, 1);
    assert.equal(await Student.countDocuments(), 1);
    assert.equal((await Student.findById(first.studentId)).rollNumber, "000A");
    assert.equal(
      (await post({ ...body, fullName: "Different Student" }, randomUUID()))
        .status,
      409,
    );
    const corrected = await (
      await post({ ...body, class10Percentage: 80 })
    ).json();
    assert.equal(corrected.academicEligibility, "eligible");
    assert.equal(first.studentId, corrected.studentId);
    assert.equal((await post(body)).status, 409);
    assert.equal((await fetch(api + "/students")).status, 404);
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
