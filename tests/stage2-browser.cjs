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
    const reviewKeys = [randomUUID(), randomUUID()];
    process.env.STAGE4_REVIEW_KEYS = reviewKeys.join(",");
    if (process.env.TEST_STAGE4_INTERNAL_BANK) {
      process.env.STAGE4_BANK_PATH = process.env.TEST_STAGE4_INTERNAL_BANK;
      process.env.STAGE4_INTERNAL_ACCESS_KEY = randomUUID();
    }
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
    // Chrome's fake camera stands in for a webcam: each stage now requires the camera notice and a working camera.
    browser = await chromium.launch({ channel: "chrome", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
    page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    await page.context().grantPermissions(["camera"], { origin: url });
    const proctorConsent = async (stage) => {
      await page.getByLabel(new RegExp("agree to camera monitoring for Stage " + stage)).check();
      await page.getByRole("button", { name: "Agree and turn on camera", exact: true }).click();
      await page.getByText("Camera connected. Keep it on until you submit this stage.").waitFor();
    };
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    // The homepage is passive: logo, name and a message, with nothing to act on.
    await page.goto(url);
    await page.getByRole("heading", { name: "BeyondSure Educational Platform" }).waitFor();
    assert.equal(await page.locator("a, button, input, select, textarea, form").count(), 0, "nothing actionable on the homepage");
    assert.equal(await page.getByText(/discount|₹/i).count(), 0);
    // The assessment entry page explains the four stages and opens Stage 1.
    await page.goto(url + "/assessment-start-educational-assesment");
    await page.getByRole("heading", { name: "Educational Assessment" }).waitFor();
    for (const heading of ["Assessment overview", "Instructions and rules", "Optional-answer policy", "Camera and activity monitoring", "Privacy and consent"])
      await page.getByRole("heading", { name: heading }).waitFor();
    await page.getByRole("cell", { name: "30 minutes" }).first().waitFor();
    await page.getByRole("link", { name: "Start Stage 1" }).click();
    await page.waitForURL(url + "/stage-1");
    await page.getByRole("heading", { name: "Student Registration" }).waitFor();
    assert.equal(await page.getByText(/Stage 1/).count(), 0);
    assert.equal(await page.getByText(/discount|₹/i).count(), 0);
    assert.equal(await page.getByRole("heading", { name: "BFSI Assessment Portal" }).count(), 0);
    // Before registering, every later stage sends the student back to the entry page.
    for (const path of ["/stage-2", "/stage3", "/stage-4", "/results"]) {
      await page.goto(url + path);
      await page.waitForURL(url + "/assessment-start-educational-assesment");
    }
    await page.goto(url + "/stage-1");
    await page.getByRole("heading", { name: "Student Registration" }).waitFor();
    await page.getByLabel("Full Name").fill("Fictional Graduate");
    await page.getByLabel("Date of Birth").fill("2004-06-15");
    const expectedAge = String(Math.floor((Date.now() - Date.parse("2004-06-15")) / (365.2425 * 864e5)));
    assert.equal(await page.locator("#age").inputValue(), expectedAge);
    await page.getByLabel("Gender").selectOption("female");
    await page.getByLabel("Email").fill("graduate." + randomUUID().slice(0, 8) + "@example.com");
    await page.getByLabel("Mobile Number").fill("+91 98" + String(Date.now()).slice(-8));
    await page.getByLabel("City").fill("Pune");
    await page.getByLabel("State").fill("Maharashtra");
    await page.getByLabel("College / University").fill("Fictional University");
    await page.getByLabel("Roll Number").fill("TEST-" + randomUUID());
    await page.locator("#degree").selectOption("Other");
    await page.getByLabel("Degree Name").fill("PGDM");
    await page.getByLabel("Specialisation").fill("Banking");
    await page.getByLabel("Graduation Year").fill("2026");
    await page.getByLabel("Current Educational / Employment Status").selectOption("student");
    for (const i of [10, 12])
      await page.getByLabel("Class " + i + " marks").fill("75");
    const click = (text) =>
      page.getByRole("button", { name: text, exact: true }).click();
    const stagePaths = { 1: "/stage-1", 2: "/stage-2", 3: "/stage3", 4: "/stage-4" };
    // There is no "Back to Home" during the stages; a student who opens another page is sent back to their stage.
    async function returnToStage(number) {
      assert.equal(await page.getByRole("button", { name: "Back to Home" }).count(), 0, "no way back to the home page");
      await page.goto(url + "/assessment-start-educational-assesment");
      if (number !== 1) await page.waitForURL(url + stagePaths[number]);
      else await page.getByRole("link", { name: "Start Stage 1" }).click();
    }
    // There are no age limits; only an impossible future date is refused before anything is sent.
    await page.getByLabel("Date of Birth").fill("2999-01-01");
    await click("Register and continue");
    await page.getByText("Enter a valid date of birth that is not in the future.").waitFor();
    await page.getByLabel("Date of Birth").fill("2004-06-15");
    await page.getByLabel("Class 10 marks").fill("92.5");
    await page.getByLabel("Class 12 marks").fill("90");
    await page.getByLabel(/completed your undergraduate/).check();
    await page.locator("#undergraduateSelect").selectOption("4");
    await page.getByLabel("Undergraduate CGPA").fill("3.5");
    await click("Register and continue");
    await page.waitForURL(url + "/stage-2");
    const registered = await Student.findOne({}).lean();
    assert.equal(registered.registration.degreeOther, "PGDM");
    assert.equal(String(registered.registration.age), expectedAge);
    // Once registered, Stage 1, the entry page and the homepage all send the student on to Stage 2.
    for (const path of ["/stage-1", "/assessment-start-educational-assesment", "/"]) {
      await page.goto(url + path);
      await page.waitForURL(url + "/stage-2");
    }
    assert.equal(await page.getByRole("link", { name: /Developer review/ }).count(), 0, "no developer review link");
    await page.getByRole("heading", { name: "What to expect" }).waitFor();
    assert.equal(await page.getByText(/Question blueprint|Empathy|Work ethics/).count(), 0, "students are not shown how many questions each competency has");
    assert.equal(await page.getByText(/1,500|1500/).count(), 0); // Revision 3: no Stage 2 total out of 1,500
    // Access code: the set picker is gone; an administrator's code fixes the set.
    assert.equal(await page.getByLabel("SET A", { exact: true }).count(), 0, "students cannot choose a set");
    const codes = require("../backend/dist/access/codes");
    await codes.initAccessCodes();
    const stage2Code = codes.formatCode((await codes.generateCode(2, "C", "browser test"))._id);
    await proctorConsent(2);
    await page.getByLabel("Enter Assessment Code").fill("ZZZZ-ZZZZ");
    await click("Start Assessment");
    await page.getByText("This is not a valid Stage 2 assessment code.").waitFor();
    await page.getByLabel("Enter Assessment Code").fill(stage2Code.toLowerCase());
    await click("Start Assessment");
    await page.getByRole("heading", { name: "Start the assessment?" }).waitFor();
    await click("Start assessment");
    await page.locator(".exam-panes").waitFor();
    // The question set is hidden: no set letter on screen, in image addresses or in browser storage.
    const setLeak = () => page.evaluate(() => {
      const text = document.body.innerText;
      const images = [...document.images].map((i) => i.src).join(" ");
      const stored = JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage });
      return [/\bSet [ABC]\b|\bSET [ABC]\b/.test(text) && "text", /assets\/assessment|[ABC]-\d{3}/.test(images) && "image", /\b[ABC]-\d{3}\b|"setId"/.test(stored) && "storage", /[?&]set=/i.test(location.href) && "url"].filter(Boolean);
    });
    assert.deepEqual(await setLeak(), [], "question set shown to the student");
    const doc = await store.attempts().findOne({});
    assert.equal(doc.setId, "C");
    async function patch(fn) {
      const [r] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === "PATCH"),
        fn(),
      ]);
      assert.equal(r.status(), 200);
      await page.getByText("Saved", { exact: true }).waitFor(); // students never see the testing label or answers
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
    await page.locator(".memory-value.number").waitFor();
    await page.reload();
    await page.locator(".memory-value.number").waitFor();
    await page.locator(".memory-cover").waitFor({ state: "hidden" });
    assert.equal(await current(), 5);
    await jump(49);
    await page.locator(".memory-value.word").waitFor();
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
    await returnToStage(2);
    await opt.nth(1).waitFor();
    assert.equal(await opt.nth(1).getAttribute("aria-pressed"), "true");
    assert.equal(await current(), vindex);
    assert.equal((await store.attempts().findOne({ _id: doc._id })).expiresAt, doc.expiresAt);
    // Rough-work tools. The scribble board is on every question; the calculator only on calculation questions.
    {
      const shots = process.env.SHOT_DIR;
      assert.equal(await page.getByRole("button", { name: "Calculator", exact: true }).count(), 0, "no calculator on a diagram question");
      const pressedBefore = await page.locator(".option[aria-pressed=true]").count();
      await click("Scribble Board");
      const board = page.getByRole("dialog", { name: "Scribble board" });
      await board.waitFor();
      const canvas = board.locator("canvas");
      const inked = () => canvas.evaluate((c) => {
        const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i]) n++;
        return n;
      });
      const box = await canvas.boundingBox();
      await page.mouse.move(box.x + 40, box.y + 40);
      await page.mouse.down();
      await page.mouse.move(box.x + 200, box.y + 110, { steps: 10 });
      await page.mouse.up();
      assert.ok((await inked()) > 0, "pencil draws");
      await board.getByRole("button", { name: "Eraser" }).click();
      await page.mouse.move(box.x + 40, box.y + 40);
      await page.mouse.down();
      await page.mouse.move(box.x + 200, box.y + 110, { steps: 10 });
      await page.mouse.up();
      assert.equal(await inked(), 0, "eraser removes the stroke");
      await board.getByRole("button", { name: "Undo" }).click();
      assert.ok((await inked()) > 0, "undo restores the erased stroke");
      await board.getByRole("button", { name: "Undo" }).click();
      assert.equal(await inked(), 0, "undo removes the pencil stroke");
      await board.getByRole("button", { name: "Redo" }).click();
      assert.ok((await inked()) > 0, "redo");
      await board.getByRole("button", { name: "Pencil" }).click();
      if (shots) await page.screenshot({ path: shots + "/scribble-board.png" });
      await board.getByRole("button", { name: "Close scribble board" }).click();
      await board.waitFor({ state: "hidden" });
      await click("Scribble Board");
      assert.ok((await inked()) > 0, "notes for this question come back when the board reopens");
      await board.getByRole("button", { name: "Clear board" }).click();
      await board.getByRole("button", { name: "Keep" }).click();
      assert.ok((await inked()) > 0, "clearing asks first");
      await board.getByRole("button", { name: "Close scribble board" }).click();
      assert.equal(await page.locator(".option[aria-pressed=true]").count(), pressedBefore, "the board never changes the answer");

      const calcIndex = doc.order.findIndex((id) => {
        const q = qs.find((x) => x.id === id);
        return q.calculatorAllowed && q.kind === "mcq";
      });
      await jump(calcIndex);
      await click("Calculator");
      const calc = page.getByRole("dialog", { name: "Calculator" });
      await calc.waitFor();
      const display = calc.locator(".calc-display span");
      await page.keyboard.type("12*5+3");
      await page.keyboard.press("Enter");
      assert.equal(await display.innerText(), "63", "keyboard arithmetic");
      await page.keyboard.press("Escape");
      await page.keyboard.type("1.5*4.2");
      await page.keyboard.press("Enter");
      assert.equal(await display.innerText(), "6.3", "decimals without floating-point noise");
      await page.keyboard.press("Escape");
      await page.keyboard.type("200+10%");
      await page.keyboard.press("Enter");
      assert.equal(await display.innerText(), "220", "percent of the running value");
      await page.keyboard.press("Escape");
      await page.keyboard.type("2+3*4");
      await page.keyboard.press("Enter");
      assert.equal(await display.innerText(), "14", "BODMAS: × before +");
      await page.keyboard.press("Escape");
      await page.keyboard.type("(2+3)*4");
      await page.keyboard.press("Enter");
      assert.equal(await display.innerText(), "20", "BODMAS: brackets first");
      await calc.getByRole("button", { name: "Clear" }).click();
      for (const k of ["Open bracket", "1", "0", "Subtract", "4", "Close bracket", "Divide", "2", "Equals"]) await calc.getByRole("button", { name: k, exact: true }).click();
      assert.equal(await display.innerText(), "3", "bracket keys");
      await calc.getByRole("button", { name: "Clear" }).click();
      for (const k of ["4", "5", "0", "Multiply", "1", "2", "Percent", "Equals"]) await calc.getByRole("button", { name: k, exact: true }).click();
      assert.equal(await display.innerText(), "54", "450 × 12% by clicking keys");
      await calc.getByRole("button", { name: "Backspace" }).click();
      assert.equal(await display.innerText(), "5");
      for (const k of ["Divide", "0", "Equals"]) await calc.getByRole("button", { name: k, exact: true }).click();
      assert.equal(await display.innerText(), "Cannot divide by zero");
      await page.keyboard.press("Escape");
      await page.keyboard.type("5++*3");
      await page.keyboard.press("Enter");
      assert.equal(await display.innerText(), "15", "repeated operators are replaced, not evaluated as code");
      if (shots) await page.screenshot({ path: shots + "/calculator.png" });
      assert.equal(await page.locator(".option[aria-pressed=true]").count(), 0, "the calculator never answers");
      await page.setViewportSize({ width: 390, height: 740 });
      await page.waitForFunction(() => {
        const r = document.querySelector(".tool-panel.calculator")?.getBoundingClientRect();
        return r && r.left >= 0 && r.right <= innerWidth;
      }, undefined, { timeout: 5000 }).catch(() => {});
      const panel = await calc.boundingBox();
      assert.ok(panel.x >= 0 && panel.x + panel.width <= 390, `calculator fits a phone screen (${JSON.stringify(panel)})`);
      if (shots) await page.screenshot({ path: shots + "/calculator-phone.png" });
      await page.setViewportSize({ width: 1366, height: 768 });
      // Moving to a question that is not a calculation closes the calculator and hides its button.
      await jump(vindex);
      await calc.waitFor({ state: "hidden" });
      assert.equal(await page.getByRole("button", { name: "Calculator", exact: true }).count(), 0);
      assert.equal((await store.attempts().findOne({ _id: doc._id })).expiresAt, doc.expiresAt, "tools never touch the timer");
    }
    // Answer elimination is on by default.
    assert.equal(await page.getByRole("button", { name: "Toggle answer elimination" }).getAttribute("aria-pressed"), "true");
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
    await page.getByText("Saved", { exact: true }).waitFor(); // students never see the testing label or answers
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
      await confirmation.getByText("You have 48 unanswered questions. Would you like to submit anyway?").waitFor();
      await confirmation.getByRole("button", { name: "Return to the assessment" }).click();
      await page.getByRole("heading", { name: "Check Your Work" }).waitFor();
      await click("Submit Test");
      await confirmation.getByRole("button", { name: "Submit anyway" }).click();
      await page.getByRole("heading", { name: "Stage 2 submitted" }).waitFor();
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
    await page.getByRole("heading", { name: "Stage 2 submitted" }).waitFor();
    assert.equal(await page.getByRole("heading", { name: "Stage 2 competency results" }).count(), 0);
    assert.equal(await page.getByRole("button", { name: /Developer review/ }).count(), 0, "no developer review");
    assert.equal(await page.getByText(/1,500|1500|qualif|rank/i).count(), 0);
    await page.getByRole("button", { name: /Request another attempt/ }).waitFor();
    if (process.env.TEST_STAGE3 === "true") {
      await page.setViewportSize({ width: 1366, height: 768 });
      const stage3 = require("../backend/dist/stage3/store");
      await stage3.initStage3();
      await require("../backend/dist/stage3/bank").seedStage3();
      await page.getByRole("link", { name: "Go to Stage 3" }).click();
      await page.getByRole("heading", { name: "Marking scheme" }).waitFor();
      const stage3Code = codes.formatCode((await codes.generateCode(3, "B", "browser test"))._id);
      await proctorConsent(3);
      await page.getByLabel("Enter Assessment Code").fill(stage3Code);
      await click("Start Assessment");
      await click("Start assessment");
      await page
        .getByRole("heading", { name: "Financial learning material" })
        .waitFor();
      assert.deepEqual(await setLeak(), [], "Stage 3 question set shown to the student");
      assert.ok(
        (await page.locator("time").innerText()).match(/^(20:00|19:5[0-9])$/),
      );
      // The three cases are shown in a different order for each student; check the material of this student's first case.
      const firstCase = await require("../backend/dist/stage3/bank").cases().findOne({ id: (await stage3.written().findOne({})).order[0] });
      assert.equal(await page.locator(".stage3-theory article").count(), firstCase.concepts.length);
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
      const beforeSwitch = await stage3.written().findOne({});
      await textarea.fill(answer);
      // Formatting buttons sit above the answer box.
      for (const name of ["Bold", "Italic", "Underline", "Bulleted list"])
        await page.getByRole("toolbar", { name: "Formatting" }).getByRole("button", { name }).waitFor();
      await returnToStage(3);
      await textarea.waitFor();
      assert.equal((await textarea.innerText()).trim(), answer.trim());
      assert.equal((await stage3.written().findOne({ _id: beforeSwitch._id })).expiresAt, beforeSwitch.expiresAt);
      await page.getByText(/5 words \/ Minimum 75/).waitFor();
      await click("Mark for Review");
      await page.reload();
      await textarea.waitFor();
      await page.waitForFunction(
        (value) => document.querySelector(".rich-input")?.innerText.trim() === value,
        answer.trim(),
      );
      await page
        .getByRole("button", { name: "Mark for Review", pressed: true })
        .waitFor();
      assert.equal((await textarea.innerText()).trim(), answer.trim());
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
      await submitDialog.getByText("You have 2 unanswered questions. Would you like to submit anyway?").waitFor();
      await submitDialog.getByRole("button", { name: "Return to the assessment" }).click();
      await click("Submit Test");
      await submitDialog.getByRole("button", { name: "Submit anyway" }).click();
      await page
        .getByRole("heading", { name: "Stage 3 submitted" })
        .waitFor();
      assert.equal(await page.getByRole("heading", { name: "Evaluation Pending" }).count(), 0);
      assert.equal(await page.getByRole("button", { name: /Developer review/ }).count(), 0, "no developer review");
      const submitted = await stage3.written().findOne({ _id: saved._id });
      assert.equal(submitted.responses[submitted.order[0]].text.trim(), answer.trim());
      assert.ok(submitted.submittedAt < submitted.expiresAt);
      console.log(
        "PASS: Stage 3 case material, writing, reload, review, early submission and pending evaluation.",
      );
      if (process.env.TEST_STAGE4 === "true") {
        const s4 = require("../backend/dist/stage4/store");
        await s4.initStage4();
        await page.getByRole("link", { name: "Go to Stage 4" }).click();
        await page.waitForURL(url + "/stage-4");
        if (process.env.TEST_STAGE4_INTERNAL_BANK) {
          const keyInput = page.getByLabel("Internal access key");
          await keyInput.waitFor();
          assert.equal(await page.getByRole("button", { name: "Start Stage 4" }).count(), 0);
          await keyInput.fill(process.env.STAGE4_INTERNAL_ACCESS_KEY);
          await click("Continue");
        }
        await page.getByText(/93 questions · 35 minutes/).waitFor();
        await page.getByRole("heading", { name: "How responses are scored" }).waitFor();
        if (require("../backend/dist/stage4/bank").stage4BankAvailable()) {
          await page.getByText(/adapted from the public-domain IPIP–HEXACO scales, based on the research of Michael C\. Ashton, Kibeom Lee and Lewis R\. Goldberg \(2007\)/).waitFor();
          assert.equal(await page.getByRole("link", { name: "International Personality Item Pool — ipip.ori.org" }).getAttribute("href"), "https://ipip.ori.org/");
          assert.equal(await page.getByText(/©|copyright/i).count(), 0);
        }
        const start = page.getByRole("button", { name: "Start Stage 4" });
        assert.equal(await start.isDisabled(), true);
        await page.getByLabel(/I consent to storing and using this assessment data/).check();
        assert.equal(await start.isDisabled(), true, "Stage 4 also needs the camera notice accepted");
        await proctorConsent(4);
        const [startResponse] = await Promise.all([
          page.waitForResponse(r => r.url().endsWith("/stage4/start")),
          start.click(),
        ]);
        const started = await startResponse.json();
        assert.equal(started.attempt.questions.length, 60);
        // Section A statements come in a different order per student; the same 60 are always present.
        assert.deepEqual(started.attempt.questions.map(q => q.id).sort(), Array.from({ length: 60 }, (_, i) => "A" + String(i + 1).padStart(2, "0")));
        assert.deepEqual(Object.keys(started.attempt.questions[0]).sort(), ["id", "options", "text"]);
        assert.deepEqual(Object.keys(started.attempt.questions[0].options[0]).sort(), ["id", "text"]);
        const first = page.getByRole("radio", { name: "Agree", exact: true });
        await Promise.all([
          page.waitForResponse(r => r.url().endsWith("/stage4/session") && r.request().method() === "PATCH"),
          first.check(),
        ]);
        await page.getByText("Overall progress · 1 of 93 answered").waitFor();
        await returnToStage(4);
        await first.waitFor();
        assert.equal(await first.isChecked(), true);
        const record = await s4.stage4Attempts().findOne({});
        assert.equal(record.expiresAt, started.attempt.expiresAt);
        assert.deepEqual(record.bank.map(x => x.length), [60, 8, 15, 10]);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await click("Mark for review");
        await page.getByRole("button", { name: "Mark for review", pressed: true }).waitFor();
        await page.reload();
        await page.getByRole("button", { name: "Mark for review", pressed: true }).waitFor();
        await click("Check your work");
        await page.getByRole("button", { name: "Question 1, answered, marked for review", exact: true }).click();
        assert.equal(await first.isChecked(), true);
        await click("Mark for review");
        await page.getByRole("button", { name: "Mark for review", pressed: false }).waitFor();
        const submitSection = async () => {
          await click("Check your work");
          await click("Submit section");
          await page.getByText(/You have \d+ unanswered questions?\. Would you like to submit anyway\?/).waitFor();
          await click("Submit anyway");
        };
        await submitSection();
        await page.getByRole("heading", { name: /Section B/ }).waitFor();
        const sectionB = await s4.stage4Attempts().findOne({});
        assert.equal(sectionB.expiresAt - sectionB.startedAt, 180_000);
        await s4.stage4Attempts().updateOne({ _id: record._id }, { $set: { expiresAt: Date.now() - 1 } });
        await page.reload();
        await page.getByRole("heading", { name: /Section C/ }).waitFor();
        await submitSection();
        await page.getByRole("heading", { name: /Section D/ }).waitFor();
        const [submitted] = await Promise.all([
          page.waitForResponse(r => r.url().endsWith("/stage4/submit")),
          submitSection(),
        ]);
        const publicView = await submitted.json();
        const finalized = await s4.stage4Attempts().findOne({ _id: record._id });
        const student = await Student.findById(finalized.studentId).lean();
        // Revision 3: no webinar eligibility or Stage 4 selection decision; the profile is descriptive only.
        assert.equal("webinarEligibility" in finalized.report, false);
        assert.equal(student.screening.stage4.bankVersion, finalized.bankVersion);
        assert.equal(finalized.report.answered, 1);
        assert.equal(JSON.stringify(publicView).includes("webinar"), false);
        assert.ok(publicView.attempt.submittedAt);
        for (const field of ["report", "questions", "answers", "progress", "marked"])
          assert.equal(field in publicView.attempt, false);
        await page.getByRole("heading", { name: "We will get back to you" }).waitFor();
        assert.equal(await page.getByRole("heading", { name: "Personality profile" }).count(), 0);
        assert.equal(await page.getByRole("link", { name: /Developer review/ }).count(), 0, "no developer review");
        assert.equal(await page.getByRole("heading", { name: "Overall situational judgement score" }).count(), 0);
        await page.getByRole("button", { name: /Request another attempt/ }).waitFor();
        // With every stage finished, reopening Stage 4 (or any earlier stage) leads to the results page.
        await page.reload();
        await page.waitForURL(url + "/results");
        await page.getByRole("heading", { name: "Your Competency Profile" }).waitFor();
        await page.goto(url + "/stage-2");
        await page.waitForURL(url + "/results");
        console.log("PASS: Stage 4 consent, answer-key isolation, refresh, section expiry, timed progression, incomplete profile and no student-facing scores.");
      }
    }
    assert.deepEqual(errors, []);
    console.log(
      "PASS: Direct registration, age, access codes, memory overlays, timer, saved answers, elimination, review, keyboard resize, refreshed routes, five display widths, loaded diagrams and final report.",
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
