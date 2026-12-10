const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const m = require("mongoose");
const domain = require("../backend/dist/assessment/domain");
const store = require("../backend/dist/assessment/store");
const { Student } = require("../backend/dist/student");
const { createApp } = require("../backend/dist/app");
const { configure } = require("../backend/dist/eligibility");
const hasBank = fs.existsSync("backend/private/bank.json");
const bank = hasBank
  ? JSON.parse(fs.readFileSync("backend/private/bank.json", "utf8"))
  : [];
test("Threshold and independent Top N policies handle inclusive score, pending status and ties", () => {
  for (const [x, status] of [
    [1124, "not_qualified"],
    [1125, "qualified"],
    [1500, "qualified"],
  ])
    assert.equal(
      domain.initialQualification("threshold", 200, x).status,
      status,
    );
  assert.equal(
    domain.initialQualification("top_n", 200, 1500).status,
    "pending",
  );
  assert.deepEqual(
    domain.ranks([900, 800, 800, 200], 2).map((r) => r.status),
    ["qualified", "tie", "tie", "not_qualified"],
  );
  assert.deepEqual(
    domain.ranks([20, 0], 200).map((r) => r.status),
    ["qualified", "qualified"],
  );
});
for (const set of ["A", "B", "C"])
  test(
    "Bank, visual options and score boundaries for Set " + set,
    { skip: !hasBank },
    () => {
      domain.validateBank(bank);
      const qs = bank.filter((q) => q.setId === set);
      const a = {
        order: domain.sequence(qs),
        options: Object.fromEntries(
          qs.map((q) => [q.id, domain.shuffle(Object.keys(q.options))]),
        ),
        responses: {},
        memory: { number: { value: "012345" }, word: { value: "lantern" } },
      };
      assert.equal(qs.find((q) => q.id === a.order[34]).memory, "number");
      assert.equal(qs.find((q) => q.id === a.order[45]).memory, "word");
      assert.equal(new Set(a.order).size, 50);
      assert.equal(domain.score(a, qs).total, 0);
      for (const q of qs) {
        a.responses[q.id] = {
          marked: true,
          eliminated: [],
          answer:
            q.memory === "number"
              ? "012345"
              : q.memory === "word"
                ? " Lantern "
                : q.kind === "typed"
                  ? "₹" + q.correct + ".00"
                  : q.correct,
        };
        if (q.visual) {
          assert.ok(
            fs.existsSync(
              "frontend/public/assets/assessment/" + q.visual + ".svg",
            ),
          );
          if (q.id.endsWith("002") || q.id.endsWith("007"))
            for (const opt of Object.keys(q.options))
              assert.ok(
                fs.existsSync(
                  "frontend/public/assets/assessment/" +
                    q.visual +
                    "-" +
                    opt +
                    ".svg",
                ),
              );
        }
      }
      const score = domain.score(a, qs);
      assert.equal(score.total, 1500);
      assert.equal(score.correct, 50);
      assert.equal(
        score.categories.reduce((s, c) => s + c.earned, 0),
        1500,
      );
      for (const q of qs.filter((q) => q.kind === "mcq")) {
        a.options[q.id] = a.options[q.id].map(domain.optionId);
        a.responses[q.id].answer = domain.optionId(q.correct);
        const item = domain.publicItem(q, a, true);
        const index = a.options[q.id].indexOf(domain.optionId(q.correct));
        assert.ok(
          item.hint.answer.startsWith(String.fromCharCode(65 + index) + " — "),
        );
      }
      assert.equal(domain.score(a, qs).total, 1500);
      a.responses[a.order[34]].answer = "12345";
      a.responses[a.order[45]].answer = "latern";
      assert.equal(domain.score(a, qs).total, 1420);
    },
  );
test(
  "Scoped API, concurrent reservations, memory gates, expiration and persisted cohort ranking",
  { skip: !hasBank || !process.env.TEST_MONGODB_URI },
  async (t) => {
    const dbName = "bfsi_exam_test_" + randomUUID().replaceAll("-", "");
    process.env.ASSESSMENT_COHORT = "unit-" + dbName;
    process.env.QUALIFICATION_MODE = "top_n";
    process.env.TOP_N_LIMIT = "1";
    const reviewKey = randomUUID();
    process.env.STAGE4_REVIEW_KEYS = reviewKey;
    process.env.SHOW_PROTOTYPE_ANSWERS = "false";
    await m.connect(process.env.TEST_MONGODB_URI, {
      dbName,
      serverSelectionTimeoutMS: 3000,
    });
    t.after(async () => {
      await m.connection.dropDatabase();
      await m.disconnect();
    });
    await Student.init();
    await store.seed();
    await store.seed();
    assert.equal(await store.questions().countDocuments(), 150);
    for (const type of ["word", "number"])
      assert.equal(
        (await store.stimuli().distinct("value", { type })).length,
        100,
      );
    const server = await new Promise((resolve) => {
      const s = createApp(configure(), []).listen(0, "127.0.0.1", () =>
        resolve(s),
      );
    });
    t.after(() => new Promise((resolve) => server.close(resolve)));
    const api = "http://127.0.0.1:" + server.address().port + "/api/v1";
    const send = async (key, path, method = "GET", body, developerKey) => {
      const r = await fetch(api + path, {
        method,
        headers: { "Content-Type": "application/json", "Idempotency-Key": key,
          ...(developerKey ? { "Stage4-Review-Key": developerKey } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, ...(await r.json()) };
    };
    async function student(ug = true) {
      const key = randomUUID();
      const r = await send(key, "/stage1/submit", "POST", {
        fullName: "Demo Graduate",
        rollNumber: "00" + randomUUID(),
        class10Percentage: 75,
        class12Percentage: 75,
        undergraduateCompleted: ug,
        ...(ug ? { undergraduateCGPA: 3, undergraduateCGPAScale: 4 } : {}),
        mbaCompleted: false,
      });
      assert.equal(r.canProceedToStage2, true);
      return key;
    }
    const path = "/stage2/exam",
      start = (k, setId) => send(k, path + "/start", "POST", { setId });
    assert.equal((await start(randomUUID(), "A")).status, 403);
    assert.equal((await send(await student(false), path + "/session")).status, 200);
    const [k, k2] = await Promise.all([student(), student()]);
    const [one, dup, other] = await Promise.all([
      start(k, "A"),
      start(k, "B"),
      start(k2, "C"),
    ]);
    assert.equal(one.attempt.id, dup.attempt.id);
    assert.equal(one.attempt.setId, dup.attempt.setId);
    assert.equal(one.attempt.expiresAt - one.attempt.startedAt, 2100000);
    const legacyExpiry = one.attempt.startedAt + 25 * 60 * 1000;
    await store
      .attempts()
      .updateOne(
        { _id: one.attempt.id },
        { $set: { expiresAt: legacyExpiry } },
      );
    const resumed = (await send(k, path + "/session")).attempt;
    assert.equal(resumed.expiresAt, legacyExpiry);
    assert.deepEqual(resumed.questions, one.attempt.questions);
    assert.ok(
      resumed.questions
        .filter((q) => q.kind === "mcq")
        .every((q) => q.options.every((o) => /^opt_[a-f]$/.test(o.id))),
    );
    assert.equal(await store.attempts().countDocuments(), 2);
    const id = one.attempt.id,
      doc = await store.attempts().findOne({ _id: id }),
      doc2 = await store.attempts().findOne({ _id: other.attempt.id });
    for (const type of ["word", "number"])
      assert.notEqual(
        doc.memory[type].stimulusId,
        doc2.memory[type].stimulusId,
      );
    assert.ok(
      one.attempt.questions.every(
        (q) => !("difficulty" in q) && !("hint" in q) && !("correct" in q),
      ),
    );
    let v = one;
    const action = (change, token = k) =>
      send(token, path + "/" + id, "PATCH", {
        revision: v.attempt.revision,
        ...change,
      });
    const visit = async (i) => {
      v = await action({ action: "visit", index: i });
      assert.equal(v.status, 200);
      return v;
    };
    assert.equal((await action({ action: "visit", index: 1 }, k2)).status, 404);
    await visit(49);
    assert.equal(v.attempt.index, 5);
    assert.equal(v.attempt.exposure.type, "number");
    assert.equal(v.attempt.exposure.value, undefined);
    assert.equal(
      (await send(k, path + "/" + id + "/exposure")).value,
      doc.memory.number.value,
    );
    assert.equal((await send(k2, path + "/" + id + "/exposure")).status, 410);
    assert.equal(
      (await send(k, path + "/session")).attempt.exposure.until,
      v.attempt.exposure.until,
    );
    assert.equal((await action({ action: "visit", index: 6 })).status, 409);
    // Advance only the isolated fixture's exposure window; the stored timer is untouched.
    await store
      .attempts()
      .updateOne(
        { _id: id },
        { $set: { "memory.number.end": Date.now() - 1 } },
      );
    assert.equal((await send(k, path + "/" + id + "/exposure")).status, 410);
    await visit(49);
    assert.equal(v.attempt.index, 15);
    assert.equal(v.attempt.exposure.type, "word");
    await store
      .attempts()
      .updateOne({ _id: id }, { $set: { "memory.word.end": Date.now() - 1 } });
    assert.equal((await action({ action: "visit", index: 34 })).status, 409);
    for (let i = 6; i <= 33; i++) await visit(i);
    await visit(34);
    const qid = v.attempt.questions[34].id;
    v = await action({
      action: "save",
      id: qid,
      response: {
        answer: doc.memory.number.value,
        eliminated: [],
        marked: true,
      },
    });
    assert.equal(v.attempt.responses[qid].marked, true);
    const stale = await action({
      action: "save",
      revision: 0,
      id: qid,
      response: { answer: "", eliminated: [], marked: false },
    });
    assert.equal(stale.status, 409);
    await visit(35);
    await visit(45);
    await visit(5);
    assert.equal(v.attempt.exposure, undefined);
    await store
      .stimuli()
      .updateMany(
        { type: "word", status: "available" },
        { $set: { active: false } },
      );
    assert.equal((await start(await student(), "B")).status, 503);
    assert.equal(await store.attempts().countDocuments(), 2);
    assert.equal(
      await store
        .stimuli()
        .countDocuments({ type: "number", status: "reserved" }),
      1,
    );
    const submitPath = path + "/" + other.attempt.id + "/submit";
    assert.equal((await send(k, submitPath, "POST")).status, 404);
    const [manual, replay] = await Promise.all([
      send(k2, submitPath, "POST"),
      send(k2, submitPath, "POST"),
    ]);
    assert.equal(manual.stage, "result");
    assert.ok(manual.attempt.submittedAt < manual.attempt.expiresAt);
    assert.deepEqual(manual.attempt, replay.attempt);
    await store
      .attempts()
      .updateMany({}, { $set: { expiresAt: Date.now() - 1000 } });
    const late = await action({
      action: "save",
      id: v.attempt.questions[5].id,
      response: { answer: "A", marked: false, eliminated: [] },
    });
    assert.equal(late.stage, "result");
    assert.equal(late.attempt.result, undefined);
    await Promise.all([store.sweep(), store.sweep()]);
    const end = await send(k, path + "/session");
    assert.equal(end.attempt.result, undefined);
    assert.equal(end.attempt.qualification, undefined);
    const review = (token) => send(token, path + "/review", "POST", {}, reviewKey);
    assert.equal((await send(k, path + "/review", "POST", {})).status, 403);
    const pending = (await review(k)).attempt;
    assert.equal(pending.result.total, 40);
    assert.equal(pending.result.details, undefined);
    assert.equal(pending.qualification.status, "pending");
    await store.closeCohort();
    assert.equal((await review(k)).attempt.qualification.status, "qualified");
    assert.equal((await review(k2)).attempt.qualification.status, "not_qualified");
    if (fs.existsSync("backend/private/stage3.json")) {
      const { cases, seedStage3 } = require("../backend/dist/stage3/bank");
      const s3 = require("../backend/dist/stage3/store");
      const { recordEvaluation } = require("../backend/dist/stage3/evaluation");
      await s3.initStage3();
      await seedStage3();
      await seedStage3();
      assert.equal(await cases().countDocuments(), 9);
      process.env.SHOW_PROTOTYPE_ANSWERS = "false";
      const [first, second] = await Promise.all(
        ["B", "C"].map((setId) => send(k, "/stage3/start", "POST", { setId })),
      );
      const a = first.attempt;
      assert.equal(a.id, second.attempt.id);
      assert.equal(a.setId, second.attempt.setId);
      assert.equal(a.expiresAt - a.startedAt, 1200000);
      assert.equal(
        a.questions.reduce((s, q) => s + q.marks, 0),
        1500,
      );
      assert.ok(a.questions.every((q) => !q.reference && !q.difficulty));
      const answer = "  Preserve   cash.  —  Plan carefully.\n";
      const change = {
        action: "save",
        id: a.questions[0].id,
        revision: a.revision,
        text: answer,
        marked: true,
      };
      const path3 = "/stage3/" + a.id;
      assert.equal((await send(k2, path3, "PATCH", change)).status, 404);
      const edit = await send(k, path3, "PATCH", change);
      assert.deepEqual(edit.attempt.responses[change.id], {
        text: answer,
        words: 4,
        marked: true,
      });
      assert.equal((await send(k, path3, "PATCH", change)).status, 409);
      assert.equal((await send(k2, path3 + "/submit", "POST", {})).status, 404);
      await s3
        .written()
        .updateOne({ _id: a.id }, { $set: { expiresAt: Date.now() - 1 } });
      await Promise.all([s3.sweepStage3(), s3.sweepStage3()]);
      const report = (
        await send(k, path3, "PATCH", {
          ...change,
          revision: edit.attempt.revision,
          text: "Late answer",
        })
      ).attempt;
      assert.deepEqual(
        (await send(k, path3 + "/submit", "POST", {})).attempt,
        report,
      );
      assert.deepEqual(report.responses, {});
      assert.deepEqual(report.questions, []);
      assert.equal(report.evaluation, undefined);
      assert.equal((await s3.written().findOne({ _id: a.id })).responses[change.id].text, answer);
      assert.equal((await send(k, "/stage3/review", "POST", {})).status, 403);
      const writtenReview = () => send(k, "/stage3/review", "POST", {}, reviewKey);
      assert.equal((await writtenReview()).totalMarks, null);
      const marking = {
        attemptId: a.id,
        method: "internal fixture",
        lines: [{ questionId: change.id, marks: [90, 60, 60, 60, 30] }],
      };
      await assert.rejects(() =>
        recordEvaluation({
          ...marking,
          lines: [{ ...marking.lines[0], marks: [91, 60, 60, 60, 30] }],
        }),
      );
      await recordEvaluation(marking);
      assert.equal(
        (await writtenReview()).totalMarks,
        300,
      );
      assert.equal((await review(k)).attempt.result.total, 40);
    }
  },
);
