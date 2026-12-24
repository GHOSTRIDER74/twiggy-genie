import { enter } from "./browser-session.js";
import { chromium } from "playwright-core";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { store } from "../src/store.js";
import { appFor } from "../src/app.js";
import { mount } from "../src/chat.js";

let now = Date.parse("2026-12-24T08:30:00+05:30");
const db = store(":memory:", () => now);
const server = appFor(db, mount, null).listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
try {
  mkdirSync(".tmp", { recursive: true });
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL ?? "chrome",
    headless: true,
  });
  for (const width of [1366, 390]) {
    const phone = width === 390;
    const page = await browser.newPage({
      viewport: { width, height: phone ? 844 : 900 },
      reducedMotion: phone ? "reduce" : "no-preference",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(7500);
    const last = page.locator("#messages .reply").last();
    const ready = () => page.waitForSelector("#exploreTab:enabled");
    async function snap(name) {
      await page.evaluate(() => document.fonts.ready);
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            Array.from(
              document.querySelectorAll(
                ".dish-choice,.journey,.recommendations",
              ),
            ).every((el) => el.scrollWidth <= el.clientWidth + 1),
        ),
      );
      await page.screenshot({
        path: ".tmp/" + name + width + ".png",
        animations: "disabled",
      });
    }
    async function turn(action) {
      const n = await page.locator(".reply").count();
      if (typeof action === "string") {
        await page.fill("#input", action);
        await page.press("#input", "Enter");
      } else await action();
      await page.locator(".reply:not(.generating)").nth(n).waitFor();
      return last.innerText();
    }
    await enter(page, "http://127.0.0.1:" + server.address().port);
    await page.goto("http://127.0.0.1:" + server.address().port);
    await ready();
    const first = await turn(() => page.click("#usual"));
    assert.match(first, /Breakfast picks/);
    assert.equal(await last.locator(".dish-choice").count(), 3);
    assert.ok(
      await last
        .locator(".dish-cover")
        .evaluateAll((nodes) =>
          nodes.every(
            (el) =>
              el.clientHeight > 48 &&
              getComputedStyle(
                el.querySelector(".plate"),
              ).backgroundImage.includes("dishes.jpg"),
          ),
        ),
    );
    assert.equal(await last.locator(".dish-stars:visible").count(), 3);
    assert.equal(await page.textContent("#count"), "0");
    assert.match(first, /min/);
    assert.match(first, /\/5/);
    if (phone)
      assert.equal(
        await page
          .locator(".dish-choice")
          .first()
          .evaluate((el) => getComputedStyle(el).animationName),
        "none",
      );
    await snap("picks");
    await page.reload();
    await ready();
    await last.locator(".dish-choice").first().waitFor();
    const name = await last.locator(".dish-choice strong").nth(1).innerText();
    const preview = await turn(() =>
      last.locator("[data-pick]").nth(1).click(),
    );
    assert.ok(preview.includes(name) && preview.includes("Say “yes”"), preview);
    assert.equal(await page.textContent("#count"), "1");
    assert.equal(
      await page.locator("#messages [data-pick]:enabled").count(),
      0,
    );
    await turn(() => last.locator(".primary").click());
    if (phone) await page.click("#openCart");
    const current = page.locator("#tracking [aria-current=step]");
    await current.waitFor();
    assert.equal(await current.innerText(), "Placed");
    assert.equal(await page.locator("#tracking .journey li").count(), 5);
    await turn(() => page.click("#tracking button"));
    await page.waitForSelector("#tracking .cancel-stop", { state: "attached" });
    assert.equal(await current.count(), 0);
    await turn("order a masala dosa");
    await turn("yes");
    if (phone) await page.click("#openCart");
    for (const [i, label] of [
      "Accepted",
      "Cooking",
      "On the way",
      "Delivered",
    ].entries()) {
      now += 30000;
      await page.waitForFunction(
        (label) =>
          document.querySelector("#tracking [aria-current=step]")
            ?.textContent === label,
        label,
      );
      assert.equal(
        await page.locator("#tracking button").count(),
        i === 0 ? 1 : 0,
      );
      if (i === 1) await snap("journey");
    }
    if (phone) await page.click("#closeCart");
    await page.click("#history");
    assert.equal(
      await page.locator(".order-history .journey .current").innerText(),
      "Delivered",
    );
    assert.equal(await page.locator(".order-history .cancel-stop").count(), 1);
    assert.deepEqual(errors, []);
    console.log(
      width +
        "px: IST recommendations, restored cards, selection, cancellation and five live stages passed.",
    );
    await page.close();
  }
} finally {
  await browser?.close();
  server.close();
  server.closeAllConnections();
  db.close();
}
