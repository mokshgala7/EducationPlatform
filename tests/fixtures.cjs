// Shared fixtures: drive fictional students through all four stages against a running local API.
// Answers are written directly into the isolated test database, then submitted through the public API.
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const store = require("../backend/dist/assessment/store");
const { Student } = require("../backend/dist/student");
const s3 = require("../backend/dist/stage3/store");
const s4 = require("../backend/dist/stage4/store");

function fixtures(api, adminKey) {
  const send = async (key, path, method = "GET", body, admin) => {
    const r = await fetch(api + path, {
      method,
      headers: { "Content-Type": "application/json", "Idempotency-Key": key, ...(admin ? { "Stage4-Review-Key": admin } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await r.json();
    return Array.isArray(json) ? Object.assign(json, { http: r.status }) : { ...json, http: r.status };
  };
  const admin = (path, body = {}) => send(randomUUID(), "/admin" + path, "POST", body, adminKey);

  // ---- helpers that drive one fictional student through all four stages
  async function stage1(name) {
    const key = randomUUID();
    const r = await send(key, "/stage1/submit", "POST", {
      fullName: name, rollNumber: "R" + randomUUID().slice(0, 8), class10Percentage: 80, class12Percentage: 80,
      undergraduateCompleted: true, undergraduateCGPA: 3, undergraduateCGPAScale: 4, mbaCompleted: false,
    });
    assert.equal(r.canProceedToStage2, true);
    const student = await Student.findOne({ ownerHash: createHash("sha256").update(key).digest("hex") }).lean();
    return { key, studentId: String(student._id) };
  }
  async function stage2(key, setId, correct) {
    const started = await send(key, "/stage2/exam/start", "POST", { setId });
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
    const { attempt } = await send(key, "/stage3/start", "POST", { setId });
    const responses = Object.fromEntries(attempt.questions.map((q) => [q.id, { text: "A structured answer for " + q.id, words: 5, marked: false }]));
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
  return { send, admin, stage1, stage2, stage3, stage4 };
}
module.exports = { fixtures };
