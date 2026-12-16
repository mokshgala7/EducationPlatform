// Browser proctoring test with Chrome's fake camera: notice gate, live local preview, no camera data sent,
// tab switching with return warning, refresh recovery, camera loss, camera off on submission, and the
// administrator Proctoring Details with access control.
// Requires TEST_MONGODB_URI pointing at a local disposable replica set, and the private banks.
const { chromium } = require("playwright-core");
const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const path = require("node:path");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { createApp } = require("../backend/dist/app");
const { configure } = require("../backend/dist/eligibility");
const { Student } = require("../backend/dist/student");
const store = require("../backend/dist/assessment/store");
const proctoring = require("../backend/dist/proctoring/store");
const { fixtures } = require("./fixtures.cjs");

// Screenshots are saved only when SCREENSHOT_DIR is set.
const shot = (p, name, fullPage = false) => process.env.SCREENSHOT_DIR
  ? p.screenshot({ path: path.join(process.env.SCREENSHOT_DIR, name), fullPage }).catch(() => {}) : Promise.resolve();
async function main() {
  const uri = process.env.TEST_MONGODB_URI;
  if (!uri || !["localhost", "127.0.0.1"].includes(new URL(uri).hostname)) throw Error("Use a local test replica set.");
  const dbName = "bfsi_proctor_browser_" + randomUUID().replaceAll("-", "");
  const url = "http://127.0.0.1:5186";
  const adminKey = randomUUID();
  process.env.STAGE4_REVIEW_KEYS = adminKey;
  process.env.ASSESSMENT_COHORT = "browser-" + dbName;
  let api, vite, browser;
  await mongoose.connect(uri, { dbName });
  try {
    await Student.init();
    await store.seed();
    await proctoring.initProctoring();
    api = await new Promise((resolve) => {
      const s = createApp(configure(), [url]).listen(0, "127.0.0.1", () => resolve(s));
    });
    const apiBase = "http://127.0.0.1:" + api.address().port + "/api/v1";
    vite = spawn(process.execPath, [path.resolve("node_modules/vite/bin/vite.js"), "--port", "5186", "--host", "127.0.0.1", "--strictPort"], {
      cwd: "frontend", env: { ...process.env, VITE_API_BASE_URL: apiBase }, stdio: "ignore",
    });
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(url)).ok) break;
      } catch {}
      await new Promise((r) => setTimeout(r, 100));
    }
    const { send, stage1 } = fixtures(apiBase, adminKey);
    const student = await stage1("Fictional Proctored Browser");
    const counts = async () => (await send(student.key, "/proctoring/status?stage=2")).counts;
    const until = async (check, message, ms = 15_000) => {
      const end = Date.now() + ms;
      for (;;) {
        const value = await check();
        if (value) return value;
        if (Date.now() > end) throw new Error("Timed out: " + message);
        await new Promise((r) => setTimeout(r, 200));
      }
    };

    browser = await chromium.launch({
      channel: "chrome",
      args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"],
    });
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    await context.grantPermissions(["camera"], { origin: url });
    await context.addInitScript((key) => {
      sessionStorage.setItem("screening-stage2-key", key);
      // Test hook: keep camera streams reachable so the test can simulate a disconnection.
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await original(constraints);
        (window.__streams ||= []).push(stream);
        window.__constraints = constraints;
        return stream;
      };
    }, student.key);
    const page = await context.newPage();
    const errors = [];
    const sent = [];
    page.on("request", (r) => {
      if (r.url().startsWith(apiBase)) sent.push({ url: r.url(), type: r.headers()["content-type"] || "", size: r.postDataBuffer()?.length ?? 0 });
    });
    page.on("pageerror", (e) => errors.push(e.message));
    const click = (name) => page.getByRole("button", { name, exact: true }).click();
    // Headless Chrome keeps every tab visible, so leaving is simulated with the exact signals a browser sends:
    // a tab switch or minimise fires blur and then visibilitychange(hidden); returning fires visibilitychange and focus.
    const leave = (hide = true) => page.evaluate((hide) => {
      window.dispatchEvent(new Event("blur"));
      if (!hide) return;
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hide);
    const comeBack = () => page.evaluate(() => {
      delete document.hidden;
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });

    // ---- consent gate before the stage starts
    await page.goto(url + "/stage-2");
    await page.getByRole("heading", { name: "Camera and activity monitoring" }).waitFor();
    const accessCodes = require("../backend/dist/access/codes");
    await accessCodes.initAccessCodes();
    const stageCode = accessCodes.formatCode((await accessCodes.generateCode(2, "A", "browser test"))._id);
    await page.getByLabel("Enter Assessment Code").fill(stageCode);
    const startButton = page.getByRole("button", { name: "Start Assessment", exact: true });
    assert.equal(await startButton.isDisabled(), true, "the stage cannot start before consent and a working camera");
    await click("Agree and turn on camera");
    assert.equal(await page.getByRole("alert").count(), 0);
    assert.equal(await startButton.isDisabled(), true, "consent box must be ticked");
    await page.getByLabel(/agree to camera monitoring for Stage 2/).check();
    await click("Agree and turn on camera");
    await page.getByText("Camera connected. Keep it on until you submit this stage.").waitFor();
    await page.getByRole("heading", { name: "Camera and activity monitoring" }).scrollIntoViewIfNeeded();
    await shot(page, "proctoring-consent.png");
    assert.equal(await page.evaluate(() => window.__constraints.audio), false, "audio is never requested");
    assert.equal(await startButton.isDisabled(), false);
    await startButton.click();
    await click("Start assessment");
    await page.locator(".exam-panes").waitFor();
    // Starting the stage enters full screen (the click is the required user action).
    await until(() => page.evaluate(() => !!document.fullscreenElement), "full screen on start");

    // ---- live local preview
    const monitor = page.getByRole("complementary", { name: "Camera monitoring" });
    await monitor.getByText("Camera on", { exact: true }).waitFor();
    await until(() => page.evaluate(() => document.querySelector(".proctoring-monitor video")?.videoWidth > 0), "preview playing");
    const box = await monitor.boundingBox();
    const header = await page.locator(".exam-top").boundingBox();
    assert.ok(box.height <= 64 && box.width <= 330, "the preview stays small: " + JSON.stringify(box));
    // Running totals for Stages 2–4 are on screen from the start.
    const tally = monitor.getByRole("definition");
    assert.deepEqual(await tally.allInnerTexts(), ["0", "0", "0", "0"]);
    assert.ok(box.y >= header.y && box.y + box.height <= header.y + header.height, "the preview sits inside the stage header");
    assert.ok(header.height <= 100, "the header keeps its height: " + header.height);
    await shot(page, "proctoring-exam.png");

    // ---- right-click, copy, cut, paste and dragging are off during the stage
    const blocked = await page.evaluate(() => {
      const fire = (type, target = document.querySelector(".exam-panes")) => {
        const event = type === "contextmenu" ? new MouseEvent(type, { bubbles: true, cancelable: true })
          : type === "dragstart" ? new DragEvent(type, { bubbles: true, cancelable: true })
          : new ClipboardEvent(type, { bubbles: true, cancelable: true });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      };
      return ["contextmenu", "copy", "cut", "paste", "dragstart"].map((t) => fire(t));
    });
    assert.deepEqual(blocked, [true, true, true, true, true], "right-click, copy, cut, paste and drag are blocked");
    await page.locator(".exam-panes").click({ button: "right" });
    await page.getByRole("status").filter({ hasText: "Right-click is turned off during the assessment." }).waitFor();
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector(".exam-panes")).userSelect), "none", "question text cannot be selected");

    // ---- tab switch: counted once, warning on return, duration recorded
    await leave();
    await new Promise((r) => setTimeout(r, 1200));
    await comeBack();
    const warning = page.getByRole("dialog", { name: "You left the assessment" });
    await warning.waitFor();
    await warning.getByText(/time away number 1 in Stage 2/).waitFor();
    await shot(page, "proctoring-warning.png");
    await until(async () => (await proctoring.proctoringEvents().findOne({ studentId: student.studentId, kind: "away", endedAt: { $exists: true } }))?.cause === "tab_hidden", "blur followed by hiding is one tab switch");
    await until(async () => (await counts()).tabSwitches === 1 && (await counts()).awayMs >= 1000, "away event stored with duration");
    await click("Return to the assessment");
    await warning.waitFor({ state: "hidden" });
    await until(async () => (await tally.allInnerTexts()).join() === "1,0,1,0" || (await tally.allInnerTexts()).join() === "1,0,0,0",
      "on-screen count shows the tab switch");

    // ---- full-screen exit: counted, warned, and the student can return to full screen
    if (!(await page.evaluate(() => !!document.fullscreenElement))) {
      await monitor.getByRole("button", { name: "Enter full screen" }).click();
      await until(() => page.evaluate(() => !!document.fullscreenElement), "re-entered full screen");
    }
    const exitsBefore = Number((await tally.allInnerTexts())[2]);
    await page.evaluate(() => document.exitFullscreen());
    const fsWarning = page.getByRole("dialog", { name: "You left the assessment" });
    await fsWarning.getByRole("heading", { name: "You left full screen" }).waitFor();
    await until(async () => Number((await tally.allInnerTexts())[2]) === exitsBefore + 1, "full-screen exit shown on screen");
    await fsWarning.getByRole("button", { name: "Return to full screen" }).click();
    await until(() => page.evaluate(() => !!document.fullscreenElement), "back in full screen");
    await until(async () => (await proctoring.proctoringEvents().findOne({ studentId: student.studentId, kind: "fullscreen", endedAt: { $exists: true } }))?.durationMs >= 0, "full-screen exit stored with duration");
    await until(async () => (await counts()).fullscreenExits === exitsBefore + 1, "server count matches");

    // ---- refresh: counts and the camera resume without asking again
    await page.reload();
    await page.locator(".exam-panes").waitFor();
    await monitor.getByText("Camera on", { exact: true }).waitFor();
    assert.equal((await counts()).tabSwitches, 1, "refresh is not a tab switch");
    await until(async () => (await proctoring.proctoringEvents().countDocuments({ studentId: student.studentId, kind: "reload" })) === 1, "reload logged");
    await leave(false); // another application window takes focus; the tab stays visible
    await new Promise((r) => setTimeout(r, 500));
    await comeBack();
    await warning.getByText(/time away number 2 in Stage 2/).waitFor();
    await click("Return to the assessment");
    await until(async () => (await proctoring.proctoringEvents().findOne({ studentId: student.studentId, kind: "away", cause: "window_blur" }))?.durationMs >= 400, "window focus loss logged");
    await until(async () => (await tally.allInnerTexts())[1] === "1", "window blur shown on screen");

    // ---- camera disconnection and reconnection
    await page.evaluate(() => window.__streams.forEach((s) => s.getVideoTracks().forEach((t) => t.stop())));
    assert.equal(await page.evaluate(() => window.__streams.length), 1, "one camera request after refresh");
    await monitor.getByText("Camera off", { exact: true }).waitFor();
    await monitor.getByRole("button", { name: "Reconnect camera" }).waitFor();
    await until(async () => (await counts()).cameraInterruptions === 1, "camera interruption logged");
    await until(async () => (await tally.allInnerTexts())[3] === "1", "camera interruption shown on screen");
    await monitor.getByRole("button", { name: "Reconnect camera" }).click();
    await monitor.getByText("Camera on", { exact: true }).waitFor();
    await until(async () => (await proctoring.proctoringEvents().findOne({ studentId: student.studentId, kind: "camera" }))?.durationMs > 0, "camera-off duration recorded");

    // ---- submission switches the camera off
    await page.getByRole("button", { name: /^Question \d+ of 50$/ }).click();
    await click("Go to Review Page");
    await page.getByRole("heading", { name: "Check Your Work" }).waitFor();
    await click("Submit Test");
    await page.getByRole("dialog", { name: "Submit your test?" }).getByRole("button", { name: "Submit anyway" }).click();
    await page.getByRole("heading", { name: "Stage 2 submitted" }).waitFor();
    assert.equal(await page.locator(".proctoring-monitor").count(), 0, "monitor removed after submission");
    assert.equal(await page.evaluate(() => {
      const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      document.body.dispatchEvent(e);
      return e.defaultPrevented;
    }), false, "right-click works again after submission");
    await until(() => page.evaluate(() => window.__streams.every((s) => s.getVideoTracks().every((t) => t.readyState === "ended"))), "camera released");
    // The camera feed never left the browser: every API request was JSON or a bodiless GET.
    assert.ok(sent.length > 0);
    for (const r of sent) assert.ok(r.size === 0 || r.type.startsWith("application/json"), "non-JSON request: " + JSON.stringify(r));
    assert.ok(sent.every((r) => r.size < 48_000), "no large uploads");
    assert.equal(sent.some((r) => /recording|chunk|frame|video/i.test(r.url)), false);

    // ---- administrator profile: proctoring details and playback
    const auth = require("../backend/dist/admin/auth");
    await auth.initAdminAuth();
    await auth.createAdmin({ email: "proctor@example.test", name: "Proctor Admin", role: "admin" }, "browser test");
    await auth.adminUsers().updateOne({ email: "proctor@example.test" },
      { $set: { passwordHash: await auth.hashPassword("Proctor-pass-2026"), mustChangePassword: false } });
    const adminPage = await context.newPage();
    await adminPage.goto(url + "/beyond-sure-admin-portal");
    await adminPage.getByLabel("Email", { exact: true }).fill("proctor@example.test");
    await adminPage.getByLabel("Password", { exact: true }).fill("Proctor-pass-2026");
    await adminPage.getByRole("button", { name: "Sign in" }).click();
    await adminPage.getByRole("heading", { name: "Dashboard" }).waitFor();
    await adminPage.getByRole("link", { name: "Proctoring", exact: true }).click();
    await adminPage.getByRole("heading", { name: "Proctoring", exact: true }).waitFor();
    const listed = adminPage.locator(".bs-main tbody tr").filter({ hasText: "Fictional" }).first();
    await listed.locator("td").nth(7).waitFor();
    // Candidates table columns: Tab Switches and Full-Screen Exits sit just before View (totals across Stages 2–4).
    const cells = await listed.locator("td").allInnerTexts();
    assert.deepEqual(cells.slice(6, 8), ["1", "1"], JSON.stringify(cells));
    await listed.getByRole("button", { name: "View" }).click();
    const details = adminPage.getByRole("region", { name: "Proctoring Details" });
    await details.waitFor();
    const stageRow = details.getByRole("row", { name: /^Stage 2/ });
    await stageRow.waitFor();
    // Tab switches 1, window blur 1, full-screen exits 1 in Stage 2.
    assert.deepEqual((await stageRow.getByRole("cell").allInnerTexts()).slice(1, 4), ["1", "1", "1"]);
    await details.getByRole("row", { name: /^Total 1 1 1/ }).waitFor();
    await details.getByRole("cell", { name: "Left full screen" }).waitFor();
    await details.getByRole("cell", { name: "Left the assessment window" }).first().waitFor();
    await details.getByRole("cell", { name: "Camera interruption" }).waitFor();
    await details.getByRole("cell", { name: "Page reloaded or reconnected" }).waitFor();
    await details.getByRole("cell", { name: "Camera notice accepted" }).waitFor();
    await details.getByRole("cell", { name: "tab switched or browser minimised" }).waitFor();
    assert.equal(await details.locator("video").count(), 0, "no recordings to play");
    await shot(adminPage, "proctoring-admin.png", true);

    // ---- access control from the browser: the student key cannot read proctoring records
    const denied = await page.evaluate(async ([base, id, key]) => (await fetch(base + "/admin/proctoring/" + id, { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key, "Stage4-Review-Key": key }, body: "{}" })).status, [apiBase, student.studentId, student.key]);
    assert.equal(denied, 401);
    assert.deepEqual(errors, [], "no page errors");
    console.log("Proctoring browser test passed.");
  } finally {
    await browser?.close();
    vite?.kill();
    await new Promise((r) => (api ? api.close(r) : r()));
    await mongoose.connection.dropDatabase().catch(() => {});
    await mongoose.disconnect();
  }
}
main().catch((error) => {
  console.error(error);
  process.exit(1);
});
