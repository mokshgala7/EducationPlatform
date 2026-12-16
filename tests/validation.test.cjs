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
  dateOfBirth: "2004-02-29",
  gender: "female",
  email: "eva@example.com",
  mobile: "+91 98765 43210",
  city: "Pune",
  state: "Maharashtra",
  institution: "Fictional University",
  degree: "MBA",
  specialisation: "Banking",
  graduationYear: 2026,
  currentStatus: "student",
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
  "dateOfBirth",
  "gender",
  "email",
  "mobile",
  "city",
  "state",
  "institution",
  "degree",
  "specialisation",
  "graduationYear",
  "currentStatus",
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

// ---- Registration fields (December 2026)
const { ageOn } = require("@bfsi/validation");
test("Age is calculated in completed years, including leap-day birthdays", () => {
  assert.equal(ageOn("2004-02-29", new Date("2026-02-28T00:00:00Z")), 21);
  assert.equal(ageOn("2004-02-29", new Date("2026-03-01T00:00:00Z")), 22);
  assert.equal(ageOn("2004-12-16", new Date("2026-12-16T00:00:00Z")), 22);
  assert.equal(ageOn("2004-12-17", new Date("2026-12-16T00:00:00Z")), 21);
  assert.equal(ageOn("2004-02-30"), undefined);
  assert.equal(ageOn("2999-01-01"), undefined);
});
for (const [label, change, ok] of [
  ["no lower age limit", { dateOfBirth: new Date(Date.now() - 10 * 365.25 * 864e5).toISOString().slice(0, 10) }, true],
  ["no upper age limit", { dateOfBirth: "1900-01-01" }, true],
  ["future date of birth", { dateOfBirth: "2999-01-01" }, false],
  ["impossible date", { dateOfBirth: "2004-02-30" }, false],
  ["invalid email", { email: "not-an-email" }, false],
  ["short mobile", { mobile: "12345" }, false],
  ["letters in mobile", { mobile: "98765abc10" }, false],
  ["Other degree without a name", { degree: "Other" }, false],
  ["Other degree with a name", { degree: "Other", degreeOther: "PGDM" }, true],
  ["degree name without Other", { degreeOther: "PGDM" }, false],
  ["unknown gender", { gender: "x" }, false],
  ["graduation year too far ahead", { graduationYear: new Date().getFullYear() + 7 }, false],
  ["client-supplied age is refused (age is derived)", { age: 30 }, false],
]) {
  test("Registration: " + label, () => assert.equal(submission.safeParse({ ...base, ...change }).success, ok));
}
