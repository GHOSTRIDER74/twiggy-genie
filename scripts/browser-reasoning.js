import { enter } from "./browser-session.js";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright-core";
import { harness } from "./harness.js";

const api = await harness();
let browser;
try {
  mkdirSync(".tmp", { recursive: true });
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL ?? "chrome",
    headless: true,
  });
  for (const width of [1280, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 850 },
    });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await enter(page, api.base);
    await page.goto(api.base);
    await page.waitForSelector("#exploreTab:enabled");
    const send = async (text, button = false) => {
      const n = await page.locator(".reply").count();
      if (button)
        await page.getByRole("button", { name: text, exact: true }).click();
      else {
        await page.fill("#input", text);
        await page.press("#input", "Enter");
      }
      const reply = page.locator(".reply:not(.generating)").nth(n);
      await reply.waitFor();
      return reply.innerText();
    };
    const r = await send("i want something high in protein");
    assert.match(r, /protein/);
    assert.match(r, /Paneer|Chole|Dal/);
    assert.doesNotMatch(r, /Dosa|Vada|cheapest/);
    assert.match(await page.textContent(".trace"), /protein/);
    await page.screenshot({
      path: ".tmp/protein" + width + ".png",
      animations: "disabled",
    });
    assert.match(await send("no dairy please"), /Chole/);
    assert.match(await send("Which has the most protein?"), /can’t verify/);
    assert.match(await send("I need at least 30g of protein"), /can’t verify/);
    assert.equal(await page.textContent("#count"), "0");
    assert.match(await send("Show unverified ideas", true), /Chole/);
    assert.match(await send("Option 1"), /Say “yes”/);
    assert.equal(await page.textContent("#count"), "1");
    await send("Clear cart");
    await send("I'm ordering lunch for myself and my friend");
    await send("He likes spicy food but I don't");
    await send("Find both");
    assert.match(await send("Add both", true), /Say “yes”/);
    assert.equal(await page.textContent("#count"), "2");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      "Protein search, opt-in, selection and group preview passed at " +
        width +
        "px",
    );
  }
} finally {
  await browser?.close();
  api.close();
}
