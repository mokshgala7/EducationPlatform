// Launch-readiness regressions: a class sharing one campus network address must not be blocked by request
// limits, and Stage 2 must keep starting when every memory item has been handed out once.
const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { existsSync } = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");
const { createApp } = require("../backend/dist/app");
const { configure } = require("../backend/dist/eligibility");
const { Student } = require("../backend/dist/student");
const store = require("../backend/dist/assessment/store");
const { registration } = require("./fixtures.cjs");
const uri = process.env.TEST_MONGODB_URI;
const hasBank = existsSync(path.join(__dirname, "../backend/private/bank-r4.json"));

async function database(t, prefix) {
  await mongoose.connect(uri, { dbName: prefix + randomUUID().replaceAll("-", ""), serverSelectionTimeoutMS: 3000 });
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await Student.init();
}

test("Request limits count per student, with a higher ceiling per network address", { skip: !uri }, async (t) => {
  await database(t, "bfsi_limits_");
  const server = await new Promise((resolve) => {
    const s = createApp(configure(), []).listen(0, "127.0.0.1", () => resolve(s));
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
  const register = (key, body) =>
    fetch(api + "/stage1/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": key },
      body: JSON.stringify(body),
    }).then((r) => r.status);

  // 120 students register within one minute from the same address (previously the 41st was blocked).
  const keys = Array.from({ length: 120 }, () => randomUUID());
  const statuses = [];
  for (let i = 0; i < keys.length; i += 20)
    statuses.push(...(await Promise.all(keys.slice(i, i + 20).map((key, n) => register(key, registration("Lab Student " + (i + n)))))));
  assert.deepEqual([...new Set(statuses)], [201], "every student on the shared address is registered");

  // 400 Stage 2 session requests within one minute from the same address (previously the 301st was blocked).
  const sessions = [];
  for (let round = 0; round < 4; round++)
    sessions.push(...(await Promise.all(keys.slice(0, 100).map((key) =>
      fetch(api + "/stage2/exam/session", { headers: { "Idempotency-Key": key } }).then((r) => r.status)))));
  assert.equal(sessions.includes(429), false, "students sharing an address are not blocked in Stage 2");

  // One student (one key) is still limited.
  const one = randomUUID(), repeated = [];
  for (let i = 0; i < 12; i++) repeated.push(await register(one, {}));
  assert.deepEqual(repeated.slice(0, 10), Array(10).fill(422));
  assert.deepEqual(repeated.slice(10), [429, 429], "a single student is limited to 10 registration attempts a minute");

  // Requests without a valid key are counted per network address.
  const anonymous = [];
  for (let i = 0; i < 12; i++) anonymous.push(await register("not-a-key-" + i, {}));
  assert.equal(anonymous.filter((s) => s === 429).length, 2, "made-up keys do not get a fresh allowance each");
});

test("Stage 2 memory items start a new cycle when all have been used", { skip: !uri || !hasBank }, async (t) => {
  await database(t, "bfsi_pool_");
  const before = { cohort: process.env.ASSESSMENT_COHORT, policy: process.env.MEMORY_POOL_EXHAUSTION };
  t.after(() => {
    for (const [name, value] of [["ASSESSMENT_COHORT", before.cohort], ["MEMORY_POOL_EXHAUSTION", before.policy]])
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
  });
  process.env.ASSESSMENT_COHORT = "pool-" + randomUUID();
  await store.seed();
  const studentId = () => String(new mongoose.Types.ObjectId());
  await store.stimuli().updateMany({}, { $set: { status: "used" } });

  delete process.env.MEMORY_POOL_EXHAUSTION;
  await assert.rejects(() => store.startAttempt(studentId(), "A", { tester: true }), { status: 503 });

  process.env.MEMORY_POOL_EXHAUSTION = "new_cycle"; // the production setting (deploy/aws/api-deploy.sh)
  const attempts = await Promise.all(Array.from({ length: 5 }, () => store.startAttempt(studentId(), "A", { tester: true })));
  for (const a of attempts)
    for (const type of ["word", "number"]) assert.ok(a.memory[type].value && a.memory[type].cycle >= 2, "item comes from a new cycle");
  assert.equal(new Set(attempts.map((a) => a.memory.word.value)).size, 5, "students in a cycle still get different items");
});

test("Stage 3 cases are given in a different order to different students", { skip: !uri || !existsSync(path.join(__dirname, "../backend/private/stage3.json")) }, async (t) => {
  await database(t, "bfsi_order_");
  const stage3 = require("../backend/dist/stage3/store");
  await stage3.initStage3();
  await require("../backend/dist/stage3/bank").seedStage3();
  const orders = [];
  for (let i = 0; i < 12; i++) {
    const a = await stage3.startWritten(String(new mongoose.Types.ObjectId()), randomUUID(), "order-test", "A", { tester: true });
    assert.equal(new Set(a.order).size, 3);
    orders.push(a.order.join());
  }
  assert.ok(new Set(orders).size > 1, "case order is shuffled per student");
});
