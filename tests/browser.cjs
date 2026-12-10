// Run against a working academic-mode API and frontend with fictional data only.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 900 },
    });
    const base = process.env.TEST_FRONTEND_URL || "http://127.0.0.1:5173";
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    await page.goto(base + "/");
    await page.getByRole("heading", { name: "BFSI Assessment Portal" }).waitFor();
    assert.equal(await page.getByLabel("Full Name").count(), 0);
    for (const [stage, path, gate] of [
      [2, "/stage-2", "Complete Stage 1 screening"],
      [3, "/stage3", "Submit Stage 2 to open Stage 3"],
      [4, "/stage-4", "Submit Stage 3 to open Stage 4"],
    ]) {
      await page.getByRole("navigation", { name: "Assessment stages" }).getByRole("link", { name: new RegExp("Stage " + stage) }).click();
      await page.waitForURL(base + path);
      await page.getByText(gate, { exact: false }).waitFor();
      await page.getByRole("link", { name: "Kunal Sir's Educational Platform" }).click();
    }
    await page.getByRole("navigation", { name: "Assessment stages" }).getByRole("link", { name: /Stage 1/ }).click();
    await page.waitForURL(base + "/stage-1");
    const name = page.getByLabel("Full Name");
    await name.waitFor();
    await page.getByRole("heading", { name: "Academic discount brackets" }).waitFor();
    const buttonColors = await page.locator("button.primary").evaluate(el => {
      const style = getComputedStyle(el);
      return [style.color, style.backgroundColor];
    });
    const luminance = color => color.match(/\d+/g).slice(0, 3).reduce((total, channel, i) => {
      const value = Number(channel) / 255;
      return total + [0.2126, 0.7152, 0.0722][i] * (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    }, 0);
    const [dark, light] = buttonColors.map(luminance).sort((a, b) => a - b);
    assert.ok((light + 0.05) / (dark + 0.05) >= 4.5, "Enrollment action has readable contrast");
    await page.getByRole("link", { name: "Developer review", exact: true }).focus();
    await page.keyboard.press("Tab");
    assert.equal(
      await name.evaluate((el) => el === document.activeElement),
      true,
    );
    const submit = page.getByRole("button", { name: "Go to Stage 2" });
    await submit.click();
    assert.ok(await page.getByText("Enter your full name.").isVisible());
    await name.fill("Demo O’Brien");
    await page.getByLabel("Roll Number").fill("00DEMO-" + randomUUID());
    for (const n of [10, 12])
      await page.getByLabel("Class " + n + " marks").fill("78.25");
    const ug = page.getByLabel("Have you completed your undergraduate degree?");
    const mba = page.getByLabel("Have you completed your MBA?");
    await mba.check();
    await page.getByLabel("MBA CGPA").fill("4");
    await submit.click();
    assert.ok(
      await page
        .getByText("Confirm undergraduate completion before adding an MBA.")
        .isVisible(),
    );
    await ug.focus();
    await page.keyboard.press("Space");
    await page.getByLabel("Undergraduate CGPA").fill("8.5");
    await page.locator("#undergraduateSelect").selectOption("other");
    await page.getByLabel("Custom scale maximum").fill("12");
    for (const width of [1280, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 850 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        "overflow at " + width,
      );
      if (width === 390) {
        const a = await name.boundingBox(),
          b = await page.getByLabel("Roll Number").boundingBox();
        assert.ok(b.y > a.y + a.height);
      }
    }
    await mba.uncheck();
    assert.equal(await page.getByLabel("MBA CGPA").count(), 0);
    const pattern = "**/api/v1/stage1/submit";
    await page.route(pattern, (r) => r.abort("connectionrefused"));
    await submit.click();
    await page
      .getByRole("alert")
      .filter({ hasText: "Could not reach" })
      .waitFor();
    assert.equal(await name.inputValue(), "Demo O’Brien");
    await page.unroute(pattern);
    const requestPromise = page.waitForRequest((r) =>
      r.url().endsWith("/stage1/submit"),
    );
    await page.getByRole("button", { name: "Retry submission" }).click();
    const body = (await requestPromise).postDataJSON();
    assert.equal(body.mbaCompleted, false);
    assert.ok(!("class11Percentage" in body));
    assert.ok(!("mbaCGPA" in body));
    assert.ok(!("mbaCGPAScale" in body));
    assert.equal(body.undergraduateCGPAScale, 12);
    await page.waitForURL("**/stage-2/instructions");
    await page.reload();
    await page
      .getByRole("heading", { name: "Aptitude and Behavioural Assessment" })
      .waitFor();
    assert.deepEqual(pageErrors, []);
    console.log(
      "PASS: keyboard focus and toggling, inline validation, four viewport widths, mobile stacking, hidden fields, failure retention, real submission, result and refreshed Stage 2 instructions.",
    );
  } finally {
    await browser.close();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
