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
    // The homepage is passive; registration opens from the assessment entry page.
    await page.goto(base + "/");
    await page.getByRole("heading", { name: "BeyondSure Educational Platform" }).waitFor();
    assert.equal(await page.getByText(/discount|₹/i).count(), 0);
    await page.goto(base + "/assessment-start-educational-assesment");
    await page.getByRole("link", { name: "Start Stage 1" }).click();
    await page.getByRole("heading", { name: "Student Registration" }).waitFor();
    assert.equal(await page.getByText(/Stage 1|discount|₹/i).count(), 0);
    const name = page.getByLabel("Full Name");
    await name.waitFor();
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
    assert.equal(await page.getByRole("link", { name: /Developer review/ }).count(), 0);
    await name.focus();
    assert.equal(await name.evaluate((el) => el === document.activeElement), true);
    const submit = page.getByRole("button", { name: "Register and continue" });
    await submit.click();
    assert.ok(await page.getByText("Enter your full name.").isVisible());
    assert.ok(await page.getByText("Enter your date of birth.").isVisible());
    await name.fill("Demo O’Brien");
    await page.getByLabel("Date of Birth").fill("2003-01-31");
    assert.match(await page.locator("#age").inputValue(), /^2\d$/);
    await page.getByLabel("Gender").selectOption("male");
    await page.getByLabel("Email").fill("demo." + randomUUID().slice(0, 8) + "@example.com");
    await page.getByLabel("Mobile Number").fill("+91 97" + String(Date.now()).slice(-8));
    await page.getByLabel("City").fill("Mumbai");
    await page.getByLabel("State").fill("Maharashtra");
    await page.getByLabel("College / University").fill("Fictional College");
    await page.locator("#degree").selectOption("MBA");
    await page.getByLabel("Specialisation").fill("Finance");
    await page.getByLabel("Graduation Year").fill("2025");
    await page.getByLabel("Current Educational / Employment Status").selectOption("graduate_seeking");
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
    assert.equal(body.degree, "MBA");
    assert.ok(!("age" in body), "age is derived on the server");
    await page.waitForURL("**/stage-2/instructions");
    await page.reload();
    await page
      .getByRole("heading", { name: "Aptitude and Behavioural Assessment" })
      .waitFor();
    assert.deepEqual(pageErrors, []);
    console.log(
      "PASS: direct registration page, new registration fields and age, keyboard focus and toggling, inline validation, four viewport widths, mobile stacking, hidden fields, failure retention, real submission, result and refreshed Stage 2 instructions.",
    );
  } finally {
    await browser.close();
  }
}
main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
