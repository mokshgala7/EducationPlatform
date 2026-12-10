const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { academicDiscount, stage4Sections } = require("@bfsi/validation");
const { stage4Bank, parseStage4Bank } = require("../backend/dist/stage4/bank");
const { stage4Report, publicQuestion } = require("../backend/dist/stage4/scoring");

test("Academic fee averages both school marks and normalized CGPA across inclusive bands", () => {
  for (const [school10, school12, cgpa, scale, rate, fee] of [
    [90, 90, 9, 10, 40, 120000], [100, 100, 10, 10, 40, 120000],
    [90, 90, 8.9999, 10, 30, 140000], [80, 80, 8, 10, 30, 140000],
    [80, 80, 7.9999, 10, 20, 160000], [70, 70, 7, 10, 20, 160000],
    [70, 70, 6.9999, 10, 10, 180000], [60, 60, 6, 10, 10, 180000],
    [60, 60, 5.9999, 10, 0, 200000], [0.07, 92.13, 8.78, 10, 10, 180000],
    [92.5, 90, 3.5, 4, 40, 120000], [60, 90, 9, 10, 30, 140000],
  ]) {
    const estimate = academicDiscount(school10, school12, cgpa, scale);
    assert.equal(estimate.discount, rate);
    assert.equal(estimate.finalFee, fee);
    assert.equal(estimate.discountAmount, 200000 - fee);
  }
  assert.equal(academicDiscount(90, 90, 9.5, 10).graduationPercentage, 95);
  assert.equal(academicDiscount(92.5, 90, 3.5, 4).graduationPercentage, 87.5);
  assert.equal(academicDiscount(92.5, 90, 3.5, 4).academicAverage, 90);
  for (const [a, b, cgpa, scale] of [
    [90, 100, undefined, 10], [90, 100, 10.01, 10],
    [90, 100, 0, 0], [90, 100, -3.5, 4], [79.999, 100, 9, 10],
  ]) assert.equal(academicDiscount(a, b, cgpa, scale), undefined);
});

test("One Stage 4 bank has fixed personality order and stable options across randomisation", () => {
  const bank = stage4Bank(false);
  const next = stage4Bank(false);
  assert.deepEqual(bank.map(q => q.length), [60, 8, 15, 10]);
  assert.equal(stage4Sections.reduce((total, s) => total + s.minutes, 0), 35);
  assert.equal(bank[0].filter(q => q.reverse).length, 29);
  assert.deepEqual(bank[0], next[0]);
  for (const [section, questions] of bank.entries()) {
    const byId = qs => qs.map(q => ({ ...q, options: [...q.options].sort((a, b) => a.id.localeCompare(b.id)) }))
      .sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(byId(questions), byId(next[section]));
  }
  assert.deepEqual(publicQuestion(bank[2][0]).options.map(x => Object.keys(x).sort()), Array(4).fill(["id", "text"]));
});

test("Stage 4 reports handle complete, reverse-scored and missing responses deterministically", () => {
  const bank = stage4Bank(false);
  const answers = Object.fromEntries(bank.flatMap((section, idx) => section.map(q => {
    const option = idx === 0 ? q.reverse ? "1" : "5"
      : idx === 1 ? String(q.expected ?? 3)
      : q.options.find(o => o.score === (idx === 2 ? 3 : 4))?.id ?? "B";
    return [q.id, { optionId: option, activeMs: 2500 }];
  })));
  const timing = [{ startedAt: 0, endedAt: 180000 }, { startedAt: 180000, endedAt: 240000 }];
  let report = stage4Report(bank, answers, timing);
  assert.equal(report.answered, 93);
  assert.ok(report.personality.every(s => s.score === 5 && s.band === "High"));
  assert.ok(report.competencies.every(s => s.score === 9 && s.band === "Strong"));
  assert.ok(report.career.every(s => s.score === 4 && s.band === "High"));
  assert.equal(report.judgement.score, 45);
  assert.equal(report.redFlags, 0);
  assert.ok(report.sector && report.role);
  const redFlag = bank[2].find(q => q.measure === "Ethics & Integrity");
  answers[redFlag.id].optionId = redFlag.options.find(o => o.score === 0).id;
  delete answers.A01;
  delete answers.Q4;
  report = stage4Report(bank, answers, timing);
  assert.equal(report.answered, 91);
  assert.equal(report.redFlags, 1);
  assert.equal(report.judgement.score, 42);
  assert.equal(report.personality.find(s => s.name === bank[0][0].measure).score, null);
  assert.ok(report.confidence.unavailable.some(s => s.includes("Q4")));
  assert.ok(!report.confidence.deductions.some(s => s.check.includes("Q4")));
  assert.equal(stage4Report(bank, {}, []).confidence.score, null);
});

const bankPath = process.env.TEST_STAGE4_BANK;
test("Internal Stage 4 bank uses official scoring maps and exact response-confidence rules", { skip: !bankPath }, () => {
  const raw = JSON.parse(readFileSync(bankPath, "utf8"));
  const bank = parseStage4Bank(raw);
  const ids = "A01 A09 A10 A12 A14 A15 A19 A20 A21 A24 A26 A28 A30 A31 A32 A35 A41 A42 A44 A46 A48 A49 A52 A53 A55 A56 A57 A59 A60".split(" ");
  assert.deepEqual(bank[0].filter(q => q.reverse).map(q => q.id), ids);
  assert.deepEqual(bank[0].map(q => q.text), raw.section_A.map(q => q.text));
  assert.deepEqual(bank[1].filter(q => q.pair).map(q => q.pair), [
    { id: "A02", opposite: false }, { id: "A10", opposite: true }, { id: "A45", opposite: true },
  ]);
  const values = Object.fromEntries(bank.slice(0, 2).flat().map(q => [q.id, { optionId: "5", activeMs: 1999 }]));
  values.Q2.optionId = "4";
  values.Q8.optionId = "3";
  const result = stage4Report(bank, values, [{ startedAt: 0, endedAt: 100000 }, { startedAt: 100000, endedAt: 239999 }]);
  assert.equal(result.confidence.score, 0);
  assert.deepEqual(result.confidence.deductions.map(x => x.points), [8, 4, 8, 20, 20, 10, 4, 20, 10, 10, 10]);
  assert.deepEqual(result.confidence.unavailable, []);
});

test("Webinar decisions use inclusive SJT thresholds, prioritize completion and flag low confidence separately", () => {
  const bank = stage4Bank(false);
  const names = ["Ethics & Integrity", "Compliance & Risk", "Customer Handling", "Accountability", "Decision-making under Pressure"];
  function decide(targets, omitAnswer = false) {
    const answers = Object.fromEntries(bank.flat().map(q => [
      q.id, { optionId: q.options[0].id, activeMs: 1000 },
    ]));
    for (const q of bank.slice(0, 2).flat()) answers[q.id].optionId = "5";
    names.forEach((name, i) => {
      let remaining = targets[i];
      for (const q of bank[2].filter(q => q.measure === name)) {
        const points = Math.min(3, remaining);
        answers[q.id].optionId = q.options.find(option => option.score === points).id;
        remaining -= points;
      }
    });
    if (omitAnswer) delete answers[bank[3][0].id];
    const report = stage4Report(bank, answers, []);
    assert.equal(report.confidence.band, "Low");
    assert.equal(report.webinarEligibility.lowResponseConfidence, true);
    return report.webinarEligibility;
  }
  const exact = decide([5, 5, 6, 6, 5]);
  assert.equal(exact.status, "Eligible for Webinar");
  assert.deepEqual(exact.reasons, []);
  assert.deepEqual(exact.checks.map(check => [check.score, check.minimum]), [[27, 27], [5, 5], [5, 5]]);
  for (const [scores, failures] of [
    [[5, 5, 6, 5, 5], ["Overall situational judgement"]],
    [[4, 5, 6, 6, 6], [names[0]]],
    [[5, 4, 6, 6, 6], [names[1]]],
    [[0, 0, 0, 0, 0], ["Overall situational judgement", ...names.slice(0, 2)]],
  ]) {
    const decision = decide(scores);
    assert.equal(decision.status, "Not Eligible for Webinar");
    assert.equal(decision.reasons.length, failures.length);
    failures.forEach((name, index) => assert.ok(decision.reasons[index].startsWith(name)));
  }
  for (const scores of [[9, 9, 9, 9, 9], [0, 0, 0, 0, 0]]) {
    const incomplete = decide(scores, true);
    assert.equal(incomplete.status, "Assessment Incomplete");
    assert.deepEqual(incomplete.reasons, ["1 required question is unanswered."]);
  }
});
