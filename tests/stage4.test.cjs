const { test } = require("node:test");
const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const { stage4Sections } = require("@bfsi/validation");
const { stage4Bank, parseStage4Bank } = require("../backend/dist/stage4/bank");
const { stage4Report, publicQuestion } = require("../backend/dist/stage4/scoring");

test("Stage 1 has no discount or fee calculation", () => {
  const shared = require("@bfsi/validation");
  for (const removed of ["academicDiscount", "academicDiscountBands", "baseCourseFee"]) assert.equal(removed in shared, false);
});

test("One Stage 4 bank keeps the same questions and options across randomisation; order is shuffled per student", () => {
  const demo = stage4Bank(false);
  assert.equal(demo.version, "synthetic-demo");
  assert.equal(demo.internal, false);
  const bank = demo.sections;
  const next = stage4Bank(false).sections;
  assert.deepEqual(bank.map(q => q.length), [60, 8, 15, 10]);
  assert.equal(stage4Sections.reduce((total, s) => total + s.minutes, 0), 35);
  assert.equal(stage4Sections.reduce((total, s) => total + s.questions, 0), 93);
  // Every section's question order differs between students; multiple-choice options (C, D) are shuffled too,
  // while the rating scale (A, B) keeps its natural order.
  const loads = Array.from({ length: 8 }, () => stage4Bank(false).sections);
  for (const section of [0, 1, 2, 3])
    assert.ok(new Set(loads.map(s => s[section].map(q => q.id).join())).size > 1, "questions are shuffled in section " + section);
  for (const section of [2, 3])
    assert.ok(new Set(loads.flatMap(s => s[section].map(q => q.options.map(o => o.id).join()))).size > 1, "options are shuffled in section " + section);
  for (const section of [0, 1])
    assert.ok(loads.every(s => s[section].every(q => q.options.map(o => o.id).join() === "1,2,3,4,5")), "the rating scale stays in order");
  for (const [section, questions] of bank.entries()) {
    const byId = qs => qs.map(q => ({ ...q, options: [...q.options].sort((a, b) => a.id.localeCompare(b.id)) }))
      .sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(byId(questions), byId(next[section]));
  }
  assert.deepEqual(publicQuestion(bank[2][0]).options.map(x => Object.keys(x).sort()), Array(4).fill(["id", "text"]));
  assert.equal(stage4Sections[0].name, "IPIP–HEXACO Personality Inventory");
});

test("Stage 4 descriptive reports handle complete, reverse-scored and missing responses deterministically", () => {
  const bank = stage4Bank(false).sections;
  const answers = Object.fromEntries(bank.flatMap((section, idx) => section.map(q => {
    const option = idx === 0 ? q.reverse ? "1" : "5"
      : idx === 1 ? String(q.expected ?? 3)
      : q.options.find(o => o.score === (idx === 2 ? 3 : 4)).id;
    return [q.id, { optionId: option, activeMs: 2500 }];
  })));
  const timing = [{ startedAt: 0, endedAt: 180000 }, { startedAt: 180000, endedAt: 240000 }];
  let report = stage4Report(bank, answers, timing, "synthetic-demo");
  assert.equal(report.answered, 93);
  assert.equal(report.required, 93);
  assert.ok(report.personality.every(s => s.score === 5 && s.band === "High"));
  assert.ok(report.competencies.every(s => s.score === s.maximum && s.band === "Strong"));
  assert.equal(report.competencies.length, 10);
  assert.ok(report.behaviour.every(s => s.score === 4 && s.band === "High"));
  assert.equal(report.behaviour.length, 7);
  assert.equal(report.judgement.score, 45);
  assert.equal(report.redFlags, 0);
  assert.equal("webinarEligibility" in report, false);
  const redFlag = bank[2].find(q => q.measure === "Ethics & Integrity");
  answers[redFlag.id].optionId = redFlag.options.find(o => o.score === 0).id;
  delete answers.A01;
  delete answers.Q4;
  report = stage4Report(bank, answers, timing);
  assert.equal(report.answered, 91);
  assert.equal(report.redFlags, 1);
  assert.equal(report.judgement.score, 42);
  assert.equal(report.personality.find(s => s.name === bank[0].find(q => q.id === "A01").measure).score, 4.6);
  assert.equal(stage4Report(bank, {}, []).answered, 0);
});

const bankPath = process.env.TEST_STAGE4_BANK || "backend/private/stage4-bank-r3.json";
test("Revision 3 bank: IPIP–HEXACO keys, re-mapped consistency pairs and response-quality consistency pairs", { skip: !existsSync(bankPath) }, () => {
  const raw = JSON.parse(readFileSync(bankPath, "utf8"));
  const parsed = parseStage4Bank(raw);
  assert.match(parsed.version, /^stage4-r3-/);
  const bank = parsed.sections;
  assert.deepEqual(bank[0].filter(q => q.reverse).map(q => q.id), raw.section_A.filter(q => q.keyed === "-").map(q => q.id));
  assert.equal(bank[0].filter(q => q.reverse).length, 26);
  assert.deepEqual(bank[0].map(q => q.text), raw.section_A.map(q => q.text));
  const text = id => raw.section_A.find(q => q.id === id).text;
  assert.deepEqual(bank[1].filter(q => q.pair).map(q => [text(q.pair.id), q.pair.opposite]), [
    ["Make plans and stick to them.", false], ["Keep in the background.", true], ["Am usually a patient person.", true],
  ]);
  const broken = structuredClone(raw);
  broken.section_A[0].reverse = !broken.section_A[0].reverse;
  assert.throws(() => parseStage4Bank(broken));
  const hexaco = structuredClone(raw);
  hexaco.version = "GPT-QTEMP-STAGE4-R008";
  assert.throws(() => parseStage4Bank(hexaco));
});

test("Legacy webinar eligibility is removed: Stage 4 produces a descriptive profile only", () => {
  assert.equal(existsSync("backend/dist/stage4/webinar.js") && existsSync("backend/src/stage4/webinar.ts"), false);
  assert.equal(existsSync("backend/src/stage4/webinarConfig.ts"), false);
  const report = stage4Report(stage4Bank(false).sections, {}, []);
  assert.deepEqual(Object.keys(report).sort(), ["answered", "bankVersion", "behaviour", "competencies", "judgement", "personality", "redFlags", "required"]);
});
