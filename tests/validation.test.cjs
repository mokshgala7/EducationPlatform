const { test } = require("node:test");
const assert = require("node:assert/strict");
const { submission } = require("@bfsi/validation");
const { evaluate, configure } = require("../backend/dist/eligibility");
const base = {
  fullName: "  Éva D’Souza-J 李  ",
  rollNumber: "001-A/2",
  class10Percentage: 0,
  class11Percentage: 75.25,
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
    "ineligible",
  );
});
for (const key of [
  "fullName",
  "rollNumber",
  "class10Percentage",
  "class11Percentage",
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
test("Academic criteria must be explicit and versioned", () => {
  for (const rules of [
    "{}",
    '{"version":"test"}',
    '{"version":"test","mbaRequired":false}',
  ])
    assert.throws(() => configure("academic", rules));
  const config = configure(
    "academic",
    JSON.stringify({
      version: "test",
      class11Percentage: 75,
      undergraduateRequired: true,
      undergraduateCGPA: { minimum: 3, scale: 4 },
    }),
  );
  assert.equal(evaluate(ug, config).academicEligibility, "eligible");
  assert.equal(
    evaluate({ ...base, class11Percentage: 70 }, config).eligibilityReasons
      .length,
    2,
  );
  assert.throws(
    () => evaluate({ ...ug, undergraduateCGPAScale: 10 }, config),
    /UNSUPPORTED_SCALE/,
  );
});

test("Each applicable qualification must independently meet 75 percent", () => {
  const data = {...mba, class10Percentage:75, class11Percentage:75, class12Percentage:75, undergraduateCGPA:3, mbaCGPA:5.25};
  const screen = changes => evaluate({...data, ...changes}, configure()).canProceedToStage2;
  assert.equal(screen({}), true);
  for (const key of ["class10Percentage","class11Percentage","class12Percentage","undergraduateCGPA","mbaCGPA"])
    assert.equal(screen({[key]:data[key]-0.01}), false, key);
  assert.equal(screen({undergraduateCompleted:false,mbaCompleted:false}),false);
});
