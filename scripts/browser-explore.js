import { enter } from "./browser-session.js";
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { harness } from "./harness.js";
const api = await harness();
let browser;
try {
  mkdirSync(".tmp", { recursive: true });
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL ?? "chrome",
    headless: true,
  });
  for (const width of [1400, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 900 },
    });
    page.setDefaultTimeout(6500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    const snap = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        animations: "disabled",
        path: ".tmp/" + name + width + ".png",
      });
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            document.querySelector("#explore").scrollWidth <=
              document.querySelector("#explore").clientWidth,
        ),
      );
    };
    await enter(page, api.base);
    await page.goto(api.base);
    await page.waitForSelector("#exploreTab:enabled");
    await snap("home");
    await page.click("#exploreTab");
    await page.waitForSelector(".venue");
    assert.equal(await page.locator(".venue").count(), 20);
    assert.equal(await page.locator(".pick").count(), 3);
    await snap("explore");
    await page.click(".pick");
    await page.waitForSelector(".highlight");
    await page.click("[data-back]");
    await page.click('[data-menu="R013"]');
    assert.equal(await page.locator(".menu-item").count(), 25);
    assert.equal(await page.locator(".add:disabled").count(), 25);
    await page.click("[data-back]");
    const cities = await page.locator("#browseCity option").allTextContents();
    assert.equal(cities.length, 6);
    for (const city of cities.filter((c) => c !== "Bengaluru")) {
      await page.selectOption("#browseCity", city);
      await page.waitForSelector(".browse-warning");
      assert.equal(await page.locator(".venue").count(), 20);
      assert.match(await page.textContent("#found"), /500 dishes/);
    }
    await page.click(".venue");
    assert.equal(await page.locator(".add:disabled").count(), 25);
    assert.equal(await page.textContent("#city"), "Bengaluru");
    await page.selectOption("#browseCity", "Bengaluru");
    await page.click("#filtersButton");
    await page.selectOption("#heat", "0");
    await page.selectOption("#cuisine", "South Indian");
    await page.selectOption("#rating", "4");
    await page.check("#available");
    await page.fill("#price", "1");
    await page.waitForSelector(".explore-note");
    await page.fill("#price", "500");
    await page.fill("#eta", "60");
    await page.fill("#query", "Chaat Hub 1");
    await page.click(".venue");
    await page.waitForSelector('[data-dish="D0013"]');
    assert.ok(
      (await page.locator(".heat-meter").allTextContents()).every((t) =>
        t.includes("0/5"),
      ),
    );
    await page.click("#filtersButton");
    await page.click("[data-clear]");
    await snap("menu");
    await page.click('[data-ask="D0013"]');
    await page.waitForSelector("#served [data-pick]");
    assert.match(await page.textContent(".receipt"), /spice 0\/5/);
    assert.equal(await page.textContent("#count"), "0");
    await page.click("#exploreTab");
    await page.click('[data-add="D0013"]');
    await page.waitForSelector(".reply .primary");
    assert.equal(
      await page.locator('[data-step="1"]').getAttribute("data-id"),
      "D0013",
    );
    await page.click("#location");
    await page.selectOption("dialog [name=max_spice]", "0");
    await page.click("dialog button[type=submit]");
    await page.waitForSelector("dialog", { state: "hidden" });
    await page.click("#exploreTab");
    await page.click('[data-menu="R001"]');
    assert.ok(await page.isDisabled('[data-add="D0001"]'));
    assert.ok(await page.isEnabled('[data-add="D0013"]'));
    assert.deepEqual(errors, []);
    await page.close();
    console.log("Explore passed at " + width + "px");
  }
} finally {
  await browser?.close();
  api.close();
}
