const { test } = require("node:test");
const assert = require("node:assert/strict");
const { submission } = require("@bfsi/validation");
const { evaluate, configure } = require("../backend/dist/eligibility");
const base = {
  fullName: "  Éva D’Souza-J 李  ",
  rollNumber: "001-A/2",
  class10Percentage: 0,
  class12Percentage: 100,
  undergraduateCompleted: false,
  mbaCompleted: false,
};
test("School-only submission preserves roll number, Unicode name and percentage boundaries", () => {
  const data = submission.parse(base);
  assert.equal(data.fullName, base.fullName.trim());
  assert.equal(data.rollNumber, base.rollNumber);
  assert.equal(
    evaluate(data, configure("prototype")).academicEligibility,
    "not_evaluated",
  );
});
for (const key of [
  "fullName",
  "rollNumber",
  "class10Percentage",
  "class12Percentage",
]) {
  test("Missing " + key, () =>
    assert.equal(
      submission.safeParse({ ...base, [key]: undefined }).success,
      false,
    ),
  );
}
for (const n of [-1, 100.01, 0.123, "82", { $gt: 0 }]) {
  test("Reject percentage " + JSON.stringify(n), () =>
    assert.equal(
      submission.safeParse({ ...base, class10Percentage: n }).success,
      false,
    ),
  );
}
const ug = {
  ...base,
  undergraduateCompleted: true,
  undergraduateCGPA: 3.41,
  undergraduateCGPAScale: 4,
};
const mba = { ...ug, mbaCompleted: true, mbaCGPA: 6.1, mbaCGPAScale: 7 };
for (const [label, data] of Object.entries({
  undergraduate: ug,
  both: mba,
  custom: { ...ug, undergraduateCGPAScale: 12.5 },
})) {
  test("Valid degree details " + label, () =>
    assert.ok(submission.safeParse(data).success),
  );
}
for (const [label, change] of Object.entries({
  negative: { undergraduateCGPA: -1 },
  excess: { undergraduateCGPA: 5 },
  missing: { undergraduateCGPA: null },
  scale: { undergraduateCGPAScale: 0 },
  mbaOnly: { ...base, mbaCompleted: true, mbaCGPA: 4, mbaCGPAScale: 5 },
  hidden: { undergraduateCompleted: false },
})) {
  test("Reject degree details " + label, () =>
    assert.equal(submission.safeParse({ ...ug, ...change }).success, false),
  );
}
test("Every valid enrollment opens Stage 2 regardless of marks or degree completion", () => {
  for (const mode of ["academic", "prototype"]) {
    const config = configure(mode, JSON.stringify({ class10Percentage: 100, undergraduateRequired: true }));
    for (const candidate of [base, ug, mba]) {
      const decision = evaluate(candidate, config);
      assert.equal(decision.canProceedToStage2, true);
      assert.deepEqual(decision.eligibilityReasons, []);
    }
  }
});
