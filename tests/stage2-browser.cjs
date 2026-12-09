// Requires TEST_MONGODB_URI pointing at a local disposable replica set, and the imported bank.
const { chromium } = require("playwright-core");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { createApp } = require("../backend/dist/app");
const { configure } = require("../backend/dist/eligibility");
const { Student } = require("../backend/dist/student");
const store = require("../backend/dist/assessment/store");
async function main() {
  const uri = process.env.TEST_MONGODB_URI;
  if (!uri || !["localhost", "127.0.0.1"].includes(new URL(uri).hostname))
    throw Error("Use a local test replica set.");
  const dbName = "bfsi_browser_" + randomUUID().replaceAll("-", "");
  let api, vite, browser, page;
  const url = "http://127.0.0.1:5185";
  await mongoose.connect(uri, { dbName });
  try {
    await Student.init();
    await store.seed();
    api = await new Promise((resolve) => {
      const s = createApp(configure(), [url]).listen(0, "127.0.0.1", () =>
        resolve(s),
      );
    });
    vite = spawn(
      process.execPath,
      [
        require("node:path").resolve("node_modules/vite/bin/vite.js"),
        "--port",
        "5185",
        "--host",
        "127.0.0.1",
        "--strictPort",
      ],
      {
        cwd: "frontend",
        env: {
          ...process.env,
          VITE_API_BASE_URL:
            "http://127.0.0.1:" + api.address().port + "/api/v1",
        },
        stdio: "ignore",
      },
    );
    for (let i = 0; i < 60; i++) {
      try {
        if ((await fetch(url)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    browser = await chromium.launch({ channel: "chrome" });
    page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    await page.goto(url + "/stage-2");
    await page.waitForURL(url + "/");
    await page.getByLabel("Full Name").fill("Fictional Graduate");
    await page.getByLabel("Roll Number").fill("TEST-" + randomUUID());
    for (const i of [10, 11, 12])
      await page.getByLabel("Class " + i + " marks").fill("75");
    const click = (text) =>
      page.getByRole("button", { name: text, exact: true }).click();
    await click("Check Eligibility");
    await page
      .getByRole("heading", { name: "Eligibility Requirements Not Met" })
      .waitFor();
    await click("Correct academic details");
    await page.getByLabel(/completed your undergraduate/).check();
    await page.getByLabel("Undergraduate CGPA").fill("7.5");
    await click("Check Eligibility");
    await page.getByRole("link", { name: "Proceed to Stage 2" }).click();
    await page.getByText("Marking scheme", { exact: true }).waitFor();
    for (const set of ["A", "B", "C"])
      await page.getByLabel("SET " + set, { exact: true }).check();
    await click("Confirm & Start Assessment");
    await click("Start assessment");
    await page.locator(".exam-panes").waitFor();
    const doc = await store.attempts().findOne({});
    assert.equal(doc.setId, "C");
    async function patch(fn) {
      const [r] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === "PATCH"),
        fn(),
      ]);
      assert.equal(r.status(), 200);
      await page.getByText("Prototype · Saved", { exact: true }).waitFor();
    }
    async function jump(index) {
      await click("Question " + ((await current()) + 1) + " of 50");
      await patch(() =>
        page
          .getByRole("button", {
            name: new RegExp("^Question " + (index + 1) + ","),
          })
          .click(),
      );
    }
    async function current() {
      return (
        Number(await page.locator(".response-panel header>b").innerText()) - 1
      );
    }
    const before = await page.locator("time").innerText();
    await page.evaluate(() => {
      const original = Date.now;
      Date.now = () => original() + 86400000;
    });
    assert.ok(
      (await page.locator("time").innerText()).startsWith(before.slice(0, 2)) ||
        (await page.locator("time").innerText()).startsWith("34"),
    );
    await click("Directions");
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    await click("Hide");
    assert.equal(await page.locator("time").count(), 0);
    await click("Show");
    await page.getByRole("separator").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(
      await page.getByRole("separator").getAttribute("aria-valuenow"),
      "52",
    );
    const qs = await store.bankFor(doc.bankVersion, doc.setId);
    // The first jump over both milestones must stop at each display, even across refresh.
    await jump(49);
    await page.getByText("Remember this number", { exact: true }).waitFor();
    await page.reload();
    await page.getByText("Remember this number", { exact: true }).waitFor();
    await page.locator(".memory-cover").waitFor({ state: "hidden" });
    assert.equal(await current(), 5);
    await jump(49);
    await page.getByText("Remember this word", { exact: true }).waitFor();
    await page.locator(".memory-cover").waitFor({ state: "hidden" });
    assert.equal(await current(), 15);
    const vindex = doc.order.findIndex((id) => id.endsWith("007"));
    await jump(vindex);
    await click("Enlarge diagram");
    await page.getByRole("dialog").waitFor();
    await click("Close dialog");
    const opt = page.locator(".option");
    await patch(() => opt.nth(0).click());
    await patch(() => opt.nth(0).click());
    assert.equal(await opt.nth(0).getAttribute("aria-pressed"), "false");
    await patch(() => opt.nth(1).click());
    await click("Toggle answer elimination");
    await patch(() => click("Eliminate B"));
    assert.ok(await opt.nth(1).isDisabled());
    await patch(() => click("Restore B"));
    assert.equal(await opt.nth(1).getAttribute("aria-pressed"), "false");
    await patch(() => opt.nth(2).click());
    await patch(() => click("Mark for Review"));
    await patch(() => click("Eliminate A"));
    const timerSeconds = async () =>
      (await page.locator("time").innerText())
        .split(":")
        .map(Number)
        .reduce((sum, part) => sum * 60 + part, 0);
    const timeBeforeReload = await timerSeconds();
    await page.waitForFunction((before) => {
      const time = document.querySelector("time")?.textContent;
      if (!time) return false;
      const [m, s] = time.split(":").map(Number);
      return m * 60 + s < before;
    }, timeBeforeReload);
    await page.reload();
    await page.locator(".option[aria-pressed=true]").waitFor();
    assert.ok(await opt.nth(0).isDisabled());
    assert.equal(await current(), vindex);
    assert.ok((await timerSeconds()) < timeBeforeReload);
    assert.equal(
      await page
        .getByRole("button", { name: "Mark for Review" })
        .getAttribute("aria-pressed"),
      "true",
    );
    await patch(() => click("Mark for Review"));
    await jump(
      doc.order.findIndex(
        (id) =>
          qs.find((q) => q.id === id).kind === "typed" &&
          !qs.find((q) => q.id === id).memory,
      ),
    );
    const input = page.getByLabel("Your response");
    await patch(() => input.fill("1,200"));
    await patch(() => input.fill(""));
    await patch(() => input.fill("85"));
    await page.reload();
    await input.waitFor();
    assert.equal(await input.inputValue(), "85");
    await page.route("**/stage2/exam/*", (route) =>
      route.request().method() === "PATCH"
        ? route.abort("connectionrefused")
        : route.continue(),
    );
    await input.fill("850");
    await page.getByRole("alert").waitFor();
    await page.unroute("**/stage2/exam/*");
    await page.reload();
    await page.waitForFunction(
      () => document.querySelector(".typed input")?.value === "850",
    );
    await page.getByText("Prototype · Saved", { exact: true }).waitFor();
    await jump(vindex);
    for (const width of [1366, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 768 });
      if (width === 390) {
        await page.reload();
        await page.locator(".stem-diagram").waitFor();
      }
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      assert.ok(
        await page.locator(".exam-footer>.dark-btn").evaluate((el) => {
          const b = el.getBoundingClientRect();
          return el.contains(
            document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2),
          );
        }),
        "footer control obscured at " + width,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "horizontal overflow at " + width,
      );
      const layout = await page.evaluate(() => {
        const rect = (s) => document.querySelector(s).getBoundingClientRect();
        return {
          top: rect(".institution-strip").bottom,
          body: rect(".exam-panes").top,
          bottom: rect(".exam-panes").bottom,
          footer: rect(".exam-footer").top,
        };
      });
      assert.ok(
        layout.top <= layout.body + 1 && layout.bottom <= layout.footer + 1,
        "overlap at " + width,
      );
      assert.ok(
        await page
          .locator(".stem-diagram")
          .evaluate((img) => img.complete && img.naturalWidth > 0),
      );
      if (process.env.EXAM_QA_SCREENSHOTS && [1366, 390].includes(width))
        await page.screenshot({
          path: require("node:path").join(
            process.env.EXAM_QA_SCREENSHOTS,
            "exam-" + width + ".png",
          ),
        });
    }
    await click("Question " + (vindex + 1) + " of 50");
    assert.equal(await page.locator(".question-grid button").count(), 50);
    await click("Go to Review Page");
    await page.getByRole("heading", { name: "Check Your Work" }).waitFor();
    await page.reload();
    await page.getByRole("heading", { name: "Check Your Work" }).waitFor();
    if (process.env.TEST_MANUAL_SUBMISSION === "true") {
      await click("Submit Test");
      const confirmation = page.getByRole("dialog", {
        name: "Submit your test?",
      });
      await confirmation.getByText(/Unanswered questions/).waitFor();
      await confirmation.getByRole("button", { name: "Close dialog" }).click();
      await page.getByRole("heading", { name: "Check Your Work" }).waitFor();
      await click("Submit Test");
      await confirmation.getByRole("button", { name: "Submit Test" }).click();
      await page.getByRole("heading", { name: "Assessment report" }).waitFor();
      const saved = await store.attempts().findOne({ _id: doc._id });
      assert.equal(saved.status, "submitted");
      assert.ok(saved.submittedAt < saved.expiresAt);
      assert.equal(saved.result.answered, 2);
      await page.reload();
    } else {
      // Advance the private test deadline; production exposes no timer override.
      await store
        .attempts()
        .updateOne(
          { _id: doc._id },
          { $set: { expiresAt: Date.now() + 1400 } },
        );
      await page.reload();
    }
    await page.getByRole("heading", { name: "Assessment report" }).waitFor();
    assert.equal(await page.locator(".report details").count(), 50);
    assert.equal(await page.locator(".report progress").count(), 8);
    assert.ok(await page.getByText(/Demonstration result/).isVisible());
    if (process.env.TEST_STAGE3 === "true") {
      await page.setViewportSize({ width: 1366, height: 768 });
      const stage3 = require("../backend/dist/stage3/store");
      await stage3.initStage3();
      await require("../backend/dist/stage3/bank").seedStage3();
      // Isolated fixture grants qualification; the API authorization still runs normally.
      await store
        .attempts()
        .updateOne(
          { _id: doc._id },
          { $set: { "qualification.status": "qualified" } },
        );
      await page.reload();
      await page.getByRole("link", { name: "Proceed to Stage 3" }).click();
      await page.getByRole("heading", { name: "Marking scheme" }).waitFor();
      for (const s of ["A", "C", "B"])
        await page.getByLabel("Set " + s, { exact: true }).check();
      await click("Confirm & Start Assessment");
      await click("Start assessment");
      await page
        .getByRole("heading", { name: "Financial learning material" })
        .waitFor();
      assert.ok(
        (await page.locator("time").innerText()).match(/^(20:00|19:5[0-9])$/),
      );
      assert.equal(await page.locator(".stage3-theory article").count(), 3);
      await page.getByRole("separator").focus();
      await page.keyboard.press("ArrowRight");
      assert.equal(
        await page.getByRole("separator").getAttribute("aria-valuenow"),
        "52",
      );
      await click("Hide");
      await click("Show");
      const textarea = page.getByLabel("Your written response");
      const answer = "  Preserve cash and compare costs.\n";
      await textarea.fill(answer);
      await page.getByText(/5 words \/ Minimum 100/).waitFor();
      await click("Mark for Review");
      await page.reload();
      await textarea.waitFor();
      await page.waitForFunction(
        (value) => document.querySelector("textarea")?.value === value,
        answer,
      );
      await page
        .getByRole("button", { name: "Mark for Review", pressed: true })
        .waitFor();
      assert.equal(await textarea.inputValue(), answer);
      assert.equal(
        await page
          .getByRole("button", { name: "Mark for Review" })
          .getAttribute("aria-pressed"),
        "true",
      );
      await click("Question 1 of 3");
      await click("Go to Review Page");
      await page.getByRole("heading", { name: "Check Your Work" }).waitFor();
      await page.setViewportSize({ width: 390, height: 768 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      const saved = await stage3.written().findOne({});
      assert.equal(saved.setId, "B");
      await click("Submit Test");
      const submitDialog = page.getByRole("dialog", {
        name: "Submit your Stage 3 test?",
      });
      await submitDialog.getByText("Unanswered questions: 2.").waitFor();
      await submitDialog.getByRole("button", { name: "Close dialog" }).click();
      await click("Submit Test");
      await submitDialog.getByRole("button", { name: "Submit Test" }).click();
      await page
        .getByRole("heading", { name: "Stage 3 Assessment Completed" })
        .waitFor();
      await page.getByRole("heading", { name: "Evaluation Pending" }).waitFor();
      await page
        .getByText("Stage 4 is under development.", { exact: true })
        .waitFor();
      const submitted = await stage3.written().findOne({ _id: saved._id });
      assert.equal(submitted.responses.B1.text, answer);
      assert.ok(submitted.submittedAt < submitted.expiresAt);
      console.log(
        "PASS: Stage 3 case material, writing, reload, review, early submission and pending evaluation.",
      );
    }
    assert.deepEqual(errors, []);
    console.log(
      "PASS: Stage 1 gate, all set controls, memory overlays, timer, saved answers, elimination, review, keyboard resize, refreshed routes, five display widths, loaded diagrams and final report.",
    );
  } catch (e) {
    if (page)
      console.error((await page.locator("body").innerText()).slice(0, 550));
    throw e;
  } finally {
    if (browser) await browser.close();
    if (vite) vite.kill();
    if (api) await new Promise((r) => api.close(r));
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
