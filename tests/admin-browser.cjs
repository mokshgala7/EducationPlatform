// Administrator dashboard and Stage 3 level-based evaluation in a real browser.
// Requires TEST_MONGODB_URI (local disposable replica set), Google Chrome and the private banks and scoring configuration.
const { chromium } = require("playwright-core");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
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
  let api, vite, browser, page;
  await mongoose.connect(uri, { dbName });
  try {
    await Student.init();
    await store.seed();
    await s3.initStage3();
    await seedStage3();
    await s4.initStage4();
    await initReports();
    api = await new Promise((resolve) => { const s = createApp(configure(), [url]).listen(0, "127.0.0.1", () => resolve(s)); });
    const base = "http://127.0.0.1:" + api.address().port + "/api/v1";
    const { stage1, stage2, stage3, stage4 } = fixtures(base, adminKey);
    const one = await stage1("Fictional Admin Student");
    await stage2(one.key, "B", true);
    await stage3(one.key, "C");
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

    await page.goto(url + "/admin");
    await page.getByRole("heading", { name: "Administrator dashboard" }).waitFor();
    await page.getByLabel("Administrator review key").fill("not-a-valid-key");
    await click("Open dashboard");
    await page.getByText(/valid .*key/i).waitFor();
    await page.getByLabel("Administrator review key").fill(adminKey);
    await click("Open dashboard");
    await page.getByRole("heading", { name: "Classification dashboard" }).waitFor();
    const quadrants = page.getByRole("list", { name: "Classification quadrants" }).getByRole("listitem");
    await quadrants.first().waitFor();
    assert.equal(await quadrants.count(), 4);
    assert.deepEqual(await quadrants.locator(".quadrant-count").allInnerTexts(), ["0 students", "0 students", "0 students", "0 students"]);
    await page.getByRole("heading", { name: "Not placed in a quadrant" }).waitFor();
    await page.getByText(/Awaiting Stage 3 evaluation/).first().waitFor();

    // Stage 3 evaluation: student answer beside the reference, approach tiers, level radios; marks computed by the system.
    await click("Stage 3 evaluation");
    await page.getByRole("heading", { name: "Stage 3 manual evaluation" }).waitFor();
    await click("Evaluate");
    await page.getByRole("heading", { name: "Evaluate Stage 3 · Set C" }).waitFor();
    const save = page.getByRole("button", { name: "Save evaluation" });
    assert.equal(await save.isDisabled(), true);
    for (let n = 1; n <= 3; n++) {
      const section = page.getByRole("region", { name: "Case " + n });
      await section.getByRole("heading", { name: /Student answer/ }).waitFor();
      await section.getByRole("heading", { name: "Expected answer" }).waitFor();
      await section.getByText(/T1 · ceiling 100%/).first().waitFor();
      await section.getByRole("radio").first().check();
      for (const criterion of ["Selection of appropriate solution", "Understanding of provided concepts", "Reasoning and justification",
        "Practical implementation", "Risk awareness"])
        await section.getByRole("radio", { name: new RegExp("^" + criterion + ".*: level " + (n === 3 ? 3 : 4) + ", ") }).check();
    }
    assert.equal(await save.isDisabled(), false);
    assert.ok(await noOverflow());
    await save.click();
    await page.getByRole("status").filter({ hasText: /saved/i }).waitFor();
    // 300 + 500 at Level 4, 700 × 3/4 = 525 at Level 3 → 1,325 of 1,500 → 8.83 (truncated) out of 10
    await page.getByText("Saved marks 300.00 of 300", { exact: false }).waitFor();
    await page.getByText("Saved marks 525.00 of 700", { exact: false }).waitFor();
    const stored = await s3.written().findOne({});
    assert.deepEqual(stored.evaluation.lines.map((l) => l.levels.join("")), ["44444", "44444", "33333"]);
    assert.equal(stored.evaluation.method, "admin-interface-levels");

    // Dashboard now shows the generated report under one quadrant (or a safeguard status) and opens it.
    await click("Dashboard");
    await page.getByRole("heading", { name: "Classification dashboard" }).waitFor();
    await quadrants.first().waitFor();
    const counts = (await quadrants.locator(".quadrant-count").allInnerTexts()).map((t) => Number.parseInt(t, 10));
    const placed = counts.findIndex((c) => c === 1);
    if (placed >= 0) await quadrants.nth(placed).click();
    else await page.getByRole("button", { name: /Provisional|Not classified/ }).first().click();
    await click("Open report");
    await page.getByRole("heading", { name: "Fictional Admin Student" }).waitFor();
    for (const heading of ["Professional categories (out of 10)", "Competency parameters (out of 10)", "Overall personality (reported separately)",
      "Personality traits (IPIP–HEXACO)", "Strengths", "Development areas", "Assessment confidence", "Evidence limitations"])
      await page.getByRole("heading", { name: heading }).waitFor();
    const text = await page.locator("main").innerText();
    assert.match(text, /Provisional prototype output/);
    assert.doesNotMatch(text, /webinar|1,500|qualified/i);
    for (const v of text.match(/\b\d+\.\d+\b/g) ?? []) assert.match(v, /^\d+\.\d{2}$/);
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await noOverflow());
    assert.deepEqual(errors, []);
    console.log("PASS: admin key gate, quadrant counts, Stage 3 level evaluation with automatic marks, report generation and display.");
  } catch (e) {
    if (page) console.error((await page.locator("body").innerText()).slice(0, 800));
    throw e;
  } finally {
    if (browser) await browser.close();
    if (vite) vite.kill();
    if (api) await new Promise((r) => api.close(r));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
main().catch((e) => { console.error(e); process.exitCode = 1; });
