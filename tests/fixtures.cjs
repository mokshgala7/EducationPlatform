// Shared fixtures: drive fictional students through all four stages against a running local API.
// Answers are written directly into the isolated test database, then submitted through the public API.
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const store = require("../backend/dist/assessment/store");
const { Student } = require("../backend/dist/student");
const s3 = require("../backend/dist/stage3/store");
const s4 = require("../backend/dist/stage4/store");

/** A complete registration body with unique email and mobile number. */
function registration(name, extra = {}) {
  const n = String(Math.floor(Math.random() * 1e9)).padStart(9, "0");
  return {
    fullName: name, rollNumber: "R" + randomUUID().slice(0, 8), dateOfBirth: "2004-06-15", gender: "prefer_not_to_say",
    email: `student.${randomUUID().slice(0, 12)}@example.com`, mobile: "+91 9" + n, city: "Mumbai", state: "Maharashtra",
    institution: "Fictional College", degree: "BBA", specialisation: "Finance", graduationYear: 2026, currentStatus: "student",
    class10Percentage: 80, class12Percentage: 80,
    undergraduateCompleted: true, undergraduateCGPA: 3, undergraduateCGPAScale: 4, mbaCompleted: false, ...extra,
  };
}
function fixtures(api, adminKey) {
  // One browser-like device token per student key, so access-code device rules behave as in a real browser.
  const devices = new Map();
  const device = (key) => devices.get(key) ?? devices.set(key, randomUUID()).get(key);
  const send = async (key, path, method = "GET", body, admin, headers = {}) => {
    const r = await fetch(api + path, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": key, "Device-Token": device(key),
        ...(admin ? { "Stage4-Review-Key": admin } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await r.json();
    return Array.isArray(json) ? Object.assign(json, { http: r.status }) : { ...json, http: r.status };
  };
  const admin = (path, body = {}) => send(randomUUID(), "/admin" + path, "POST", body, adminKey);
  // Access codes are generated once per stage and set through the administrator API.
  const codes = new Map();
  async function code(stage, setId) {
    const id = stage + setId;
    if (!codes.has(id)) {
      const list = await admin("/codes/generate", { stage, setId });
      assert.equal(list.http, 200);
      codes.set(id, list.find((c) => c.stage === stage && c.setId === setId && c.status === "active").code);
    }
    return codes.get(id);
  }

  // ---- helpers that drive one fictional student through all four stages
  async function stage1(name) {
    const key = randomUUID();
    const r = await send(key, "/stage1/submit", "POST", registration(name));
    assert.equal(r.canProceedToStage2, true);
    const student = await Student.findOne({ ownerHash: createHash("sha256").update(key).digest("hex") }).lean();
    return { key, studentId: String(student._id) };
  }
  async function stage2(key, setId, correct) {
    const started = await send(key, "/stage2/exam/start", "POST", { code: await code(2, setId) });
    const id = started.attempt.id;
    const a = await store.attempts().findOne({ _id: id });
    const qs = await store.questions().find({ id: { $in: a.order } }).toArray();
    const responses = {};
    for (const q of qs) {
      const key = q.memory ? a.memory[q.memory].value : q.kind === "mcq" ? "opt_" + q.correct.toLowerCase() : q.correct;
      responses[q.id] = { answer: correct ? key : "", eliminated: [], marked: false };
    }
    await store.attempts().updateOne({ _id: id }, { $set: { responses } });
    const done = await send(key, "/stage2/exam/" + id + "/submit", "POST");
    assert.equal(done.stage, "result");
    return id;
  }
  async function stage3(key, setId) {
    const { attempt } = await send(key, "/stage3/start", "POST", { code: await code(3, setId) });
    // Students see case aliases; the stored attempt is keyed by bank IDs.
    const { order } = await s3.written().findOne({ _id: attempt.id });
    const responses = Object.fromEntries(order.map((id) => [id, { text: "A structured answer for " + id, words: 5, marked: false }]));
    await s3.written().updateOne({ _id: attempt.id }, { $set: { responses } });
    const submitted = await send(key, "/stage3/" + attempt.id + "/submit", "POST", {});
    assert.ok(submitted.attempt.submittedAt);
    return attempt.id;
  }
  async function stage4({ key, studentId }, strong) {
    let v = await send(key, "/stage4/start", "POST", { consent: true });
    assert.equal(v.http, 200);
    const record = await s4.stage4Attempts().findOne({ studentId, submittedAt: { $exists: false } });
    assert.match(record.bankVersion, /^stage4-r3-/);
    const [A, B, C, D] = record.bank;
    const answers = {};
    const put = (id, optionId) => (answers[id] = { optionId, activeMs: 3000 });
    for (const q of A) put(q.id, strong ? (q.reverse ? "2" : "4") : "3");
    for (const q of C) put(q.id, q.options.find((o) => o.score === (strong ? 3 : 1)).id);
    for (const q of D) put(q.id, q.options.find((o) => o.score === (strong ? 4 : 2)).id);
    for (const q of B) {
      if (q.pair) {
        const v = Number(answers[q.pair.id].optionId);
        put(q.id, String(q.pair.opposite ? 6 - v : v));
      } else put(q.id, String(q.expected ?? 2));
    }
    await s4.stage4Attempts().updateOne({ _id: record._id }, { $set: { answers } });
    for (let section = 0; section < 4; section++) {
      const current = await s4.stage4Attempts().findOne({ _id: record._id });
      v = await send(key, "/stage4/submit", "POST", { revision: current.revision });
      assert.equal(v.http, 200);
    }
    const final = await s4.stage4Attempts().findOne({ _id: record._id });
    assert.ok(final.submittedAt);
    return final;
  }
  return { send, admin, code, device, stage1, stage2, stage3, stage4 };
}
module.exports = { fixtures, registration };
