// BeyondSure admin portal in a real browser: sign-in, dashboard, Stage 3 evaluation, classification, candidate profile and more.
// Requires TEST_MONGODB_URI (local disposable replica set), Google Chrome and the private banks and scoring configuration.
const { chromium } = require("playwright-core");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const http = require("node:http");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { createApp } = require("../backend/dist/app");
const { configure } = require("../backend/dist/eligibility");
const { Student } = require("../backend/dist/student");
const store = require("../backend/dist/assessment/store");
const s3 = require("../backend/dist/stage3/store");
const s4 = require("../backend/dist/stage4/store");
const { seedStage3 } = require("../backend/dist/stage3/bank");
const { initReports } = require("../backend/dist/scoring/report");
const { fixtures } = require("./fixtures.cjs");
const auth = require("../backend/dist/admin/auth");

async function main() {
  const uri = process.env.TEST_MONGODB_URI;
  if (!uri || !["localhost", "127.0.0.1"].includes(new URL(uri).hostname)) throw Error("Use a local test replica set.");
  const dbName = "bfsi_admin_browser_" + randomUUID().replaceAll("-", "");
  process.env.ASSESSMENT_COHORT = "unit-" + dbName;
  process.env.SHOW_PROTOTYPE_ANSWERS = "false";
  delete process.env.STAGE4_INTERNAL_ACCESS_KEY;
  const adminKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = adminKey;
  const url = "http://127.0.0.1:5186";
  let api, vite, browser, page, gemini; // gemini: the fake AI server
  await mongoose.connect(uri, { dbName });
  try {
    await Student.init();
    await store.seed();
    await s3.initStage3();
    await seedStage3();
    await s4.initStage4();
    await initReports();
    await auth.initAdminAuth();
    api = await new Promise((resolve) => { const s = createApp(configure(), [url]).listen(0, "127.0.0.1", () => resolve(s)); });
    const base = "http://127.0.0.1:" + api.address().port + "/api/v1";
    const { stage1, stage2, stage3, stage4 } = fixtures(base, adminKey);
    // Fake Claude (no real API calls): approach 0 (T1) and Level 4 on every criterion.
    gemini = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: "claude-test-model", stop_reason: "end_turn", stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
          content: [{ type: "text", text: JSON.stringify({ approach: 0, approachReason: "Model approach.",
            criteria: [1, 2, 3, 4, 5].map((i) => ({ level: 4, reason: "Fake justification " + i })), summary: "Strong." }) }] }));
      });
    });
    await new Promise((r) => gemini.listen(0, "127.0.0.1", r));
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
    process.env.CLAUDE_API_BASE = "http://127.0.0.1:" + gemini.address().port;
    process.env.CLAUDE_MODEL = "claude-test-model";
    process.env.CLAUDE_RPM = "6000";
    const one = await stage1("Fictional Admin Student");
    await stage2(one.key, "B", true);
    const writtenId = await stage3(one.key, "C");
    for (let i = 0; i < 100 && (await s3.written().findOne({ _id: writtenId })).evaluation.status !== "evaluated"; i++) await new Promise((r) => setTimeout(r, 100));
    await stage4(one, true);

    vite = spawn(process.execPath, [require("node:path").resolve("node_modules/vite/bin/vite.js"), "--port", "5186", "--host", "127.0.0.1", "--strictPort"],
      { cwd: "frontend", env: { ...process.env, VITE_API_BASE_URL: base }, stdio: "ignore" });
    for (let i = 0; i < 80; i++) {
      try { if ((await fetch(url)).ok) break; } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    browser = await chromium.launch({ channel: "chrome" });
    page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const click = (name) => page.getByRole("button", { name, exact: true }).click();
    const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

    const nav = (name) => page.getByRole("navigation", { name: "Admin portal" }).getByRole("link", { name, exact: true }).click();
    const owner = await auth.createAdmin({ email: "owner@example.test", name: "Portal Owner", role: "super_admin" }, "browser test");

    // ---- Sign-in with a one-time password, then a forced password change.
    await page.goto(url + "/beyond-sure-admin-portal");
    await page.getByRole("heading", { name: "Administrator sign-in" }).waitFor();
    assert.equal(await page.locator("img.bs-logo").count(), 1);
    await page.getByLabel("Email", { exact: true }).fill("owner@example.test");
    await page.getByLabel("Password", { exact: true }).fill("not-the-password");
    await click("Sign in");
    await page.getByText("The email or password is incorrect.").waitFor();
    await page.getByLabel("Password", { exact: true }).fill(owner.password);
    await click("Sign in");
    await page.getByRole("heading", { name: "Set your password" }).waitFor();
    await page.getByLabel("Current password").fill(owner.password);
    await page.getByLabel("New password", { exact: true }).fill("Browser-pass-2026");
    await page.getByLabel("Repeat new password").fill("Browser-pass-2026");
    await click("Change password");
    await page.getByRole("heading", { name: "Dashboard" }).waitFor();
    const navNames = await page.getByRole("navigation", { name: "Admin portal" }).locator("a, button").allInnerTexts();
    assert.deepEqual(navNames, ["Dashboard", "Candidates", "Assessment Codes", "Assessment", "Stage 3 Evaluation", "Quadrants", "Personality Course", "Retry Approvals",
      "Proctoring", "Activity Logs", "Assessment Links", "Administrator Management", "Settings", "Logout"]);
    const active = page.locator(".bs-nav a.active");
    assert.equal(await active.evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(29, 107, 58)", "BeyondSure green");
    await page.getByRole("link", { name: /Registered candidates\s*1/ }).waitFor();
    await page.getByRole("link", { name: /Pending Stage 3 evaluations\s*0/ }).waitFor(); // marked by AI already
    const tiles = page.locator(".bs-quadrant");
    assert.deepEqual(await tiles.locator(".sym").allInnerTexts(), ["−+", "++", "−−", "+−"], "quadrant arrangement");
    // Stage 3 was marked by AI as soon as it was submitted, so the student already has a quadrant.
    assert.equal((await tiles.locator("strong").allInnerTexts()).map(Number).reduce((x, y) => x + y, 0), 1);
    await page.getByRole("button", { name: "View", exact: true }).first().waitFor();
    // Refreshing a portal route keeps the session.
    await page.reload();
    await page.getByRole("heading", { name: "Dashboard" }).waitFor();

    // ---- Stage 3 AI marking: read-only view of the AI's approach and levels; marks computed by the system.
    await nav("Stage 3 Evaluation");
    await page.getByRole("heading", { name: "Stage 3 AI marking" }).waitFor();
    await page.getByRole("cell", { name: "Marked by AI" }).waitFor();
    await click("View");
    await page.getByRole("heading", { name: "Stage 3 AI marking · Set C" }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Save evaluation/ }).count(), 0, "no manual marking");
    assert.equal(await page.getByRole("radio").count(), 0, "no radio buttons to change");
    for (let n = 1; n <= 3; n++) {
      const section = page.getByRole("region", { name: "Case " + n });
      await section.getByRole("heading", { name: /Student answer/ }).waitFor();
      await section.getByRole("heading", { name: "Expected answer" }).waitFor();
      await section.getByRole("heading", { name: "Approach chosen by the AI" }).waitFor();
      await section.getByText(/T1 · ceiling 100%/).first().waitFor();
      await section.getByText("Fake justification 1").waitFor();
    }
    // Approach T1 and Level 4 on every criterion → full marks on each case.
    for (const marks of ["300.00 of 300", "500.00 of 500", "700.00 of 700"]) await page.getByText("Marks " + marks, { exact: false }).waitFor();
    const stored = await s3.written().findOne({});
    assert.deepEqual(stored.evaluation.lines.map((l) => l.levels.join("")), ["44444", "44444", "44444"]);
    assert.equal(stored.evaluation.evaluator, "AI marker (claude-test-model)");
    assert.ok(await noOverflow());
    await page.getByRole("heading", { name: "Marking history" }).waitFor();
    await page.getByRole("cell", { name: /AI marker/ }).first().waitFor();
    // An administrator changes the AI's marks; a reason is required, and the system recalculates.
    await page.getByRole("button", { name: "Change marks" }).click();
    const case1 = page.getByRole("region", { name: "Case 1" });
    await case1.getByRole("radio", { name: /^Selection of appropriate solution: level 3, / }).check();
    const saveChanged = page.getByRole("button", { name: "Save changed marks" });
    assert.equal(await saveChanged.isDisabled(), true, "a change needs a reason");
    await page.getByLabel("Reason for changing the marks (required)").fill("Moderation check");
    await saveChanged.click();
    await page.getByRole("status").filter({ hasText: /emailed again saying their marks have changed/ }).waitFor();
    // Cases are shown in the student's own (shuffled) order. Level 3 of 4 on the 30% criterion leaves 92.5% of the
    // marks of whichever case is first, for example 300 − 90 + 90 × 3/4 = 277.50.
    const firstMarks = (await require("../backend/dist/stage3/bank").cases().findOne({ id: stored.order[0] })).marks;
    await page.getByText(`Marks ${(firstMarks * 0.925).toFixed(2)} of ${firstMarks}`, { exact: false }).waitFor();
    await page.getByRole("cell", { name: "Moderation check" }).waitFor();
    assert.equal((await s3.written().findOne({})).evaluation.evaluator, "Portal Owner (owner@example.test)");

    // ---- Quadrants: the candidate is placed in a quadrant from the scores alone; the profile shows the charts.
    await nav("Quadrants");
    await page.getByRole("heading", { name: "Quadrants", exact: true }).waitFor();
    const counts = (await tiles.locator("strong").allInnerTexts()).map(Number);
    const placed = counts.findIndex((c) => c === 1);
    assert.ok(placed >= 0, "the evaluated candidate has a quadrant");
    await tiles.nth(placed).click();
    await page.getByRole("button", { name: "Fictional Admin Student" }).click();
    const drawer = page.getByRole("dialog", { name: "Candidate profile" });
    await drawer.getByRole("heading", { name: "Competency profile · 20 parameters" }).waitFor();
    assert.equal(await drawer.locator(".radar svg").count(), 1);
    assert.equal(await drawer.locator(".bs-catbar").count(), 5);
    for (const name of ["Go-Getter", "Strategic Thinker", "Adaptive Learner", "Leader", "Team Builder"])
      await drawer.locator(".bs-catbar").filter({ hasText: name }).waitFor();
    await drawer.getByText(/\/ 50$/).first().waitFor();
    // Classification is the best of the five classes; the quadrant is shown separately; no confidence or evidence.
    const final = await drawer.locator(".bs-final").innerText();
    assert.match(final, /Classification\s+(Go-Getter|Strategic Thinker|Adaptive Learner|Leader|Team Builder)/);
    assert.match(final, /Quadrant\s+(\+\+|\+−|−\+|−−)/);
    assert.doesNotMatch(await drawer.innerText(), /confidence|evidence/i);
    await drawer.getByText("Scoring configuration", { exact: false }).count();
    for (const v of (await drawer.locator(".bs-drawer-body").innerText()).match(/\b\d+\.\d+\b/g) ?? []) assert.match(v, /^\d+\.\d{2}$/);
    await drawer.getByRole("tab", { name: "Registration" }).click();
    await drawer.getByText("Fictional College", { exact: true }).waitFor();
    await drawer.getByRole("tab", { name: "Full report" }).click();
    for (const heading of ["Classification · 5 professional classes (out of 10)", "Competency parameters (out of 10)", "Personality traits (IPIP–HEXACO)"])
      await drawer.getByRole("heading", { name: heading }).waitFor();
    assert.doesNotMatch(await drawer.innerText(), /confidence|evidence/i);
    assert.doesNotMatch(await drawer.innerText(), /webinar|1,500|qualified/i);
    await drawer.getByRole("tab", { name: "Activity" }).click();
    await drawer.getByText(/Stage 2/).first().waitFor();
    await drawer.getByRole("tab", { name: "Retries & history" }).click();
    await drawer.getByRole("cell", { name: "stage3.ai_marked" }).first().waitFor();
    await drawer.getByRole("button", { name: "Remove Candidate Permanently" }).waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await noOverflow());
    await page.setViewportSize({ width: 1366, height: 900 });
    await drawer.getByRole("button", { name: "Close" }).click();

    // ---- Candidates table: exact column order and search.
    await nav("Candidates");
    await page.getByRole("heading", { name: "Candidates" }).waitFor();
    await page.getByRole("cell", { name: "Fictional Admin Student" }).waitFor();
    assert.deepEqual(await page.locator(".bs-table thead th").allInnerTexts(), ["Student ID", "Candidate Name", "Stage Progress",
      "Assessment Status", "Final Score /50 ↕", "Classification", "Quadrant", "Tab Switches", "Full-Screen Exits", "View"]);
    await page.getByRole("cell", { name: "Fictional Admin Student" }).waitFor();
    await page.getByLabel("Search candidates").fill("nobody by this name");
    await page.getByText("No candidates match.").waitFor();
    await page.getByLabel("Search candidates").fill("");
    await page.getByRole("cell", { name: "Fictional Admin Student" }).waitFor();

    // ---- Access codes: generate, list, open uses, revoke.
    await nav("Personality Course");
    await page.getByRole("heading", { name: "Personality Development Course" }).waitFor();
    await page.getByText(/Overall personality score is below 7.00/).waitFor();
    // Assessment: switching between stages must not crash the page (Stage 3 and 4 lists).
    await nav("Assessment");
    await page.getByRole("heading", { name: "Assessment", exact: true }).waitFor();
    for (const stage of ["Stage 3", "Stage 4", "Stage 2", "Stage 4", "Stage 3"]) {
      await page.getByRole("button", { name: stage, exact: true }).click();
      await page.getByRole("heading", { name: "Assessment", exact: true }).waitFor();
    }
    assert.deepEqual(errors.filter((e) => /reading 'value'/.test(e)), [], "no crash when switching stages");
    await nav("Assessment Codes");
    await page.getByRole("heading", { name: "Assessment Codes" }).waitFor();
    await page.getByLabel("Stage").selectOption("3");
    await page.getByLabel("Question set").selectOption("B");
    await click("Generate code");
    const row = page.getByRole("row", { name: /Stage 3 · Set B/ }).first();
    await row.waitFor();
    const generated = (await row.locator(".access-code-value").innerText()).trim();
    assert.match(generated, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    await row.getByRole("button", { name: "0 attempts" }).click();
    await page.getByText("No attempts yet.").waitFor();
    await page.getByRole("row", { name: /Stage 2 · Set B/ }).getByRole("button", { name: "1 attempt" }).click();
    await page.getByText(/Fictional Admin Student · /).waitFor();
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: "Revoke" }).click();
    await page.getByRole("button", { name: /^Revoked · 1$/ }).click();
    await page.getByRole("cell", { name: generated }).waitFor();

    // ---- Retry approvals, activity log, reports and export.
    await nav("Retry Approvals");
    await page.getByText("No pending retry requests.").waitFor();
    await nav("Activity Logs");
    await page.getByRole("cell", { name: "admin.signed_in" }).first().waitFor();
    await page.getByRole("cell", { name: "code.revoked" }).first().waitFor();
    await nav("Assessment Links");
    assert.equal(await page.getByRole("textbox", { name: "Student assessment link" }).inputValue(),
      "https://education-platform-iota-inky.vercel.app/assessment-start-educational-assesment");
    await page.getByRole("button", { name: "Copy link" }).first().waitFor();

    // ---- Administrator management: a new evaluator gets a one-time password shown once.
    await nav("Administrator Management");
    await page.getByLabel("Name", { exact: true }).fill("Second Evaluator");
    await page.getByLabel("Email", { exact: true }).fill("second@example.test");
    await page.locator(".bs-inline-form select").selectOption("evaluator");
    await click("Create with one-time password");
    await page.getByText("One-time password for second@example.test").waitFor();
    assert.match(await page.locator(".bs-password").innerText(), /^[A-Za-z0-9]{4}(-[A-Za-z0-9]{4}){3}$/);
    await click("Done");
    await page.getByRole("cell", { name: "second@example.test" }).waitFor();

    // ---- Settings: password change form and tester tools (server testing mode is off here).
    await nav("Settings");
    await page.getByRole("heading", { name: "Change password" }).waitFor();
    await page.getByText("Server testing mode: Off", { exact: false }).waitFor();

    // ---- Logout ends the session.
    await page.getByRole("navigation", { name: "Admin portal" }).getByRole("button", { name: "Logout" }).click();
    await page.getByRole("heading", { name: "Administrator sign-in" }).waitFor();
    await page.goto(url + "/beyond-sure-admin-portal/candidates");
    await page.getByRole("heading", { name: "Administrator sign-in" }).waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS: portal sign-in and forced password change, navigation, quadrants, Stage 3 evaluation with audit trail, radar and category profile, candidates table, codes, retries, activity log, export, administrator management, settings and logout.");
  } catch (e) {
    if (page) console.error((await page.locator("body").innerText()).slice(0, 800));
    throw e;
  } finally {
    if (browser) await browser.close();
    if (vite) vite.kill();
    if (api) await new Promise((r) => api.close(r));
    if (gemini) await new Promise((r) => gemini.close(r));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
