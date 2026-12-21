const { registration } = require("./fixtures.cjs");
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
const hasBank = fs.existsSync("backend/private/bank.json") && fs.existsSync("backend/private/bank-r4.json");
const bank = hasBank
  ? JSON.parse(fs.readFileSync("backend/private/bank-r4.json", "utf8"))
  : [];
// r003 is kept for attempts started before r004 (historical compatibility).
const bankR3 = hasBank ? JSON.parse(fs.readFileSync("backend/private/bank.json", "utf8")) : [];
const { scoringConfig } = require("../backend/dist/scoring/config");
const { stage2Scores } = require("../backend/dist/scoring/engine");
const cfg = fs.existsSync("backend/private/scoring/bfsi-scoring-config-r3.json") ? scoringConfig() : null;
const competencies = (set, a, qs) => stage2Scores(cfg, set, domain.outcomes(a, qs));
const allTen = (r) =>
  Object.values(r.parameters).every((v) => v && v.eq(10)) && r.overallPersonality.eq(10) && r.workingMemory.eq(10);
test("Legacy Stage 2 qualification, ranking and the 1,500-mark total are removed", () => {
  assert.equal(domain.initialQualification, undefined);
  assert.equal(domain.ranks, undefined);
  assert.equal(domain.score, undefined);
  assert.equal(typeof domain.itemResults, "function");
});
for (const [label, source] of [["r004", () => bank], ["r003 (historical)", () => bankR3]])
for (const set of ["A", "B", "C"])
  test(
    `Bank ${label}, visual options and score boundaries for Set ${set}`,
    { skip: !hasBank },
    () => {
      const bank = source();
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
      assert.equal(domain.itemResults(a, qs).answered, 0);
      if (cfg) assert.ok(Object.values(competencies(set, a, qs).parameters).every((v) => v === null || v.isZero()));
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
              "backend/assets/assessment/" + q.visual + ".svg",
            ),
          );
          if (q.id.endsWith("002") || q.id.endsWith("007"))
            for (const opt of Object.keys(q.options))
              assert.ok(
                fs.existsSync(
                  "backend/assets/assessment/" +
                    q.visual +
                    "-" +
                    opt +
                    ".svg",
                ),
              );
        }
      }
      const result = domain.itemResults(a, qs);
      assert.equal(result.answered, 50);
      assert.ok(result.details.every((d) => d.status === "correct"));
      assert.equal(result.details.reduce((s, d) => s + d.marks, 0), 1500);
      assert.equal("total" in result, false);
      if (cfg) assert.ok(allTen(competencies(set, a, qs)));
      for (const q of qs.filter((q) => q.kind === "mcq")) {
        a.options[q.id] = a.options[q.id].map(domain.optionId);
        a.responses[q.id].answer = domain.optionId(q.correct);
        const item = domain.publicItem(q, a, true);
        const index = a.options[q.id].indexOf(domain.optionId(q.correct));
        assert.ok(
          item.hint.answer.startsWith(String.fromCharCode(65 + index) + " — "),
        );
      }
      if (cfg) assert.ok(allTen(competencies(set, a, qs)));
      a.responses[a.order[34]].answer = "12345";
      a.responses[a.order[45]].answer = "latern";
      assert.equal(domain.itemResults(a, qs).details.filter((d) => d.status === "incorrect").length, 2);
      if (cfg) {
        const wrongMemory = competencies(set, a, qs);
        assert.ok(wrongMemory.workingMemory.isZero());
        assert.ok(wrongMemory.parameters.P01.lt(10));
      }
    },
  );
test("r004 bank: same blueprint as r003, answer keys aligned with the unchanged scoring configuration, calculator only on calculation questions", { skip: !hasBank }, () => {
  const { checkScoringKeys } = require("../backend/dist/assessment/store");
  assert.equal(domain.bankVersion, "r004-bfsi-quant-v1");
  assert.equal(domain.bankVersions["r003-recall-v1"].scoredAs, domain.bankVersions["r004-bfsi-quant-v1"].scoredAs);
  if (cfg) assert.equal(cfg.stage2.bankVersion, domain.bankVersions[domain.bankVersion].scoredAs);
  const old = new Map(bankR3.map((q) => [q.id, q]));
  let revised = 0;
  for (const q of bank) {
    const o = old.get(q.id);
    assert.ok(o, q.id);
    for (const k of ["setId", "category", "difficulty", "marks", "kind", "memory", "visual"]) assert.deepEqual(q[k], o[k], `${q.id} ${k}`);
    if (q.kind === "mcq") assert.equal(q.correct, o.correct, `${q.id} keeps its correct option ID`);
    if (q.stem !== o.stem) revised++;
    if (!["Reasoning ability", "Business acumen", "Financial acumen"].includes(q.category))
      assert.deepEqual({ stem: q.stem, options: q.options }, { stem: o.stem, options: o.options }, `${q.id}: behavioural questions are unchanged`);
    assert.equal(typeof q.calculatorAllowed, "boolean", q.id);
    if (q.calculatorAllowed) {
      assert.ok(!q.memory && !q.visual, `${q.id}: no calculator on memory or visual items`);
      assert.match(q.category, /Reasoning|Business|Financial/);
    }
    if (q.kind === "mcq") assert.equal(new Set(Object.values(q.options)).size, 4, `${q.id}: four distinct options`);
  }
  assert.equal(revised, 51, "17 revised questions in each set");
  for (const set of "ABC") {
    const qs = bank.filter((q) => q.setId === set);
    assert.equal(qs.filter((q) => q.calculatorAllowed).length, 16, `Set ${set} calculator questions`);
    assert.ok(qs.reduce((s, q) => s + q.maxSeconds, 0) <= 35 * 60, `Set ${set} fits in 35 minutes`);
  }
  checkScoringKeys("r004-bfsi-quant-v1", bank);
  checkScoringKeys("r003-recall-v1", bankR3);
  if (cfg) {
    const broken = bank.map((q) => q.id === "A-011" ? { ...q, correct: q.correct === "A" ? "B" : "A" } : q);
    assert.throws(() => checkScoringKeys("r004-bfsi-quant-v1", broken), /A-011/);
  }
  // Students never receive the category; calculation questions carry the calculator flag.
  const q = bank.find((x) => x.calculatorAllowed && x.kind === "mcq");
  const a = { options: { [q.id]: Object.keys(q.options).map(domain.optionId) } };
  const item = domain.publicItem(q, a, false);
  assert.equal("category" in item, false);
  assert.equal(item.calculator, true);
  const plain = bank.find((x) => !x.calculatorAllowed && x.kind === "mcq" && !x.visual);
  assert.equal("calculator" in domain.publicItem(plain, { options: { [plain.id]: Object.keys(plain.options).map(domain.optionId) } }, false), false);
  assert.equal(domain.publicItem(q, a, false, true).category, q.category, "stored results keep the category for administrators");
});
test(
  "Scoped API, concurrent reservations, memory gates, expiration, no qualification gate and level-based Stage 3 marking",
  { skip: !hasBank || !process.env.TEST_MONGODB_URI },
  async (t) => {
    const dbName = "bfsi_exam_test_" + randomUUID().replaceAll("-", "");
    process.env.ASSESSMENT_COHORT = "unit-" + dbName;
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
    // Both bank versions are stored: r004 for new attempts, r003 for attempts that started on it.
    assert.equal(await store.questions().countDocuments(), 300);
    assert.equal(await store.questions().countDocuments({ version: domain.bankVersion }), 150);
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
    const devices = new Map();
    const send = async (key, path, method = "GET", body, developerKey) => {
      if (!devices.has(key)) devices.set(key, randomUUID());
      const r = await fetch(api + path, {
        method,
        headers: { "Content-Type": "application/json", "Idempotency-Key": key, "Device-Token": devices.get(key),
          ...(developerKey ? { "Stage4-Review-Key": developerKey } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: r.status, ...(await r.json()) };
    };
    async function student(ug = true) {
      const key = randomUUID();
      const r = await send(key, "/stage1/submit", "POST", registration("Demo Graduate", {
        rollNumber: "00" + randomUUID(),
        class10Percentage: 75,
        class12Percentage: 75,
        undergraduateCompleted: ug,
        ...(ug ? { undergraduateCGPA: 3, undergraduateCGPAScale: 4 } : { undergraduateCGPA: undefined, undergraduateCGPAScale: undefined }),
        mbaCompleted: false,
      }));
      assert.equal(r.canProceedToStage2, true);
      return key;
    }
    // Students start with administrator-issued codes; each code fixes the question set.
    const codeFor = async (stage, setId) => {
      const r = await fetch(api + "/admin/codes/generate", { method: "POST",
        headers: { "Content-Type": "application/json", "Stage4-Review-Key": reviewKey }, body: JSON.stringify({ stage, setId }) });
      return (await r.json()).find((c) => c.stage === stage && c.setId === setId && c.status === "active").code;
    };
    const codes = { A: await codeFor(2, "A"), B: await codeFor(2, "B"), C: await codeFor(2, "C") };
    const path = "/stage2/exam",
      start = (k, setId) => send(k, path + "/start", "POST", { code: codes[setId] });
    assert.equal((await send(randomUUID(), path + "/start", "POST", { setId: "A" })).status, 403);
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
    assert.equal("qualification" in end.attempt, false);
    // The student-facing developer review was removed: scores are read server-side.
    assert.equal((await send(k, path + "/review", "POST", {}, reviewKey)).status, 404);
    const { stage2Review } = require("../backend/dist/scoring/report");
    const ownerOf = (token) => require("node:crypto").createHash("sha256").update(token).digest("hex");
    const review = async (token) => {
      const doc = await Student.findOne({ ownerHash: ownerOf(token) }).lean();
      const attempt = await store.attempts().findOne({ studentId: String(doc._id) });
      const result = await stage2Review(attempt);
      return { attempt: { ...attempt, result } };
    };
    const pending = (await review(k)).attempt;
    assert.equal(pending.result.answered, 1);
    assert.equal(pending.result.unanswered, 49);
    assert.equal(pending.result.details, undefined);
    assert.equal("total" in pending.result, false);
    assert.equal("qualification" in pending, false);
    if (cfg) {
      assert.equal(pending.result.configVersion, cfg.meta.configVersion);
      // Only the number-recall item was answered (correctly); the blank word-recall item scores 0 in the denominator.
      const wm = Object.values(cfg.stage2.items).filter((it) => it.set === pending.setId && it.weights.WM);
      const number = wm.find((it) => it.typed.answerSource.includes("number"));
      const expected = (10 * number.marks) / wm.reduce((t, it) => t + it.marks, 0);
      assert.equal(pending.result.workingMemory.display, expected.toFixed(2));
    }
    await store.closeCohort();
    for (const token of [k, k2]) {
      assert.equal("qualification" in (await review(token)).attempt, false);
      const doc = await Student.findOne({ ownerHash: require("node:crypto").createHash("sha256").update(token).digest("hex") }).lean();
      assert.equal(doc.screening.stage2.canProceedToStage3, true);
      assert.equal(doc.currentStage, 3);
    }
    if (fs.existsSync("backend/private/stage3.json")) {
      const { cases, seedStage3 } = require("../backend/dist/stage3/bank");
      const s3 = require("../backend/dist/stage3/store");
      const { recordEvaluation } = require("../backend/dist/stage3/evaluation");
      await s3.initStage3();
      await seedStage3();
      await seedStage3();
      assert.equal(await cases().countDocuments(), 9);
      process.env.SHOW_PROTOTYPE_ANSWERS = "false";
      const stage3Codes = { B: await codeFor(3, "B"), C: await codeFor(3, "C") };
      const [first, second] = await Promise.all(
        ["B", "C"].map((setId) => send(k, "/stage3/start", "POST", { code: stage3Codes[setId] })),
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
      const storedWritten = await s3.written().findOne({ _id: a.id });
      const bankCase = storedWritten.order[Number(change.id.slice(1)) - 1]; // admins mark by the real case ID
      assert.equal(storedWritten.responses[bankCase].text, answer);
      assert.equal((await send(k, "/stage3/review", "POST", {}, reviewKey)).status, 404);
      const { evaluationView } = require("../backend/dist/stage3/evaluation");
      const writtenReview = () => evaluationView(a.id);
      assert.equal((await writtenReview()).score10 ?? null, null);
      const marking = {
        attemptId: a.id,
        method: "internal fixture",
        evaluator: "Fixture evaluator",
        lines: [{ questionId: bankCase, approachIndex: 0, levels: [4, 4, 4, 4, 4] }],
      };
      await assert.rejects(() =>
        recordEvaluation({
          ...marking,
          lines: [{ ...marking.lines[0], levels: [5, 4, 4, 4, 4] }],
        }),
      );
      await assert.rejects(() => recordEvaluation({ ...marking, lines: [{ ...marking.lines[0], marks: [90, 60, 60, 60, 30] }] }));
      await recordEvaluation(marking);
      const evaluated = await writtenReview();
      // Cases come in a different order per student: full levels on this one case earn its marks out of 1,500,
      // shown out of 10 and truncated to two decimals (for example 300 of 1,500 → 2.00).
      const caseMarks = (await require("../backend/dist/stage3/bank").cases().findOne({ id: bankCase })).marks;
      assert.equal(evaluated.score10.display, (Math.floor((caseMarks * 1000) / 1500) / 100).toFixed(2));
      const stored = (await s3.written().findOne({ _id: a.id })).evaluation;
      assert.deepEqual(stored.lines.find((l) => l.questionId === bankCase).levels, [4, 4, 4, 4, 4]);
      assert.equal(stored.lines.filter((l) => l.questionId !== bankCase).every((l) => l.marks === 0), true);
      assert.equal((await review(k)).attempt.result.answered, 1);
    }
  },
);
