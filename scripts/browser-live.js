import { enter } from "./browser-session.js";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
mkdirSync(".tmp", { recursive: true });
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL ?? "chrome",
  headless: true,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1380, height: 850 },
  });
  page.setDefaultTimeout(75000);
  await enter(page, "http://localhost:" + (process.env.PORT || 3000));
  await page.goto("http://localhost:" + (process.env.PORT || 3000));
  await page.waitForSelector("#plates");
  await page.evaluate(() => {
    window.updates = [];
    const observer = new MutationObserver(() => {
      const s = document.querySelector(".generating .prose")?.textContent;
      if (s && s !== window.updates.at(-1)) window.updates.push(s);
    });
    observer.observe(document.querySelector("#messages"), {
      subtree: true,
      childList: true,
    });
  });
  const say = async (text) => {
    await page.fill("#input", text);
    await page.press("#input", "Enter");
    await page.waitForSelector(".reply:last-child:not(.generating) summary");
  };
  await say("Show me spicy options under ₹300 within 30 minutes, no peanuts");
  const updates = await page.evaluate(() => window.updates);
  console.log("Distinct partial replies rendered by Chrome:", updates.length);
  assert.ok(updates.length >= 2);
  await page.reload();
  await page.waitForSelector(".reply");
  await say("Choose the fastest one");
  await page.waitForSelector(".reply .primary");
  assert.equal(await page.textContent("#count"), "1");
  await page.waitForSelector(".receipt");
  const composerVisible = () =>
    page.evaluate(
      () =>
        document.querySelector("#composer").getBoundingClientRect().bottom <=
        innerHeight,
    );
  assert.ok(await composerVisible());
  await page.screenshot({ path: ".tmp/live-chat.png", animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => {
    const scroll = document.getElementById("scroll");
    scroll.scrollTop = scroll.scrollHeight;
  });
  assert.ok(await composerVisible());
  await page.screenshot({
    path: ".tmp/live-mobile.png",
    animations: "disabled",
  });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  console.log("Refresh, streaming and mobile layout passed");
} finally {
  await browser.close();
}
