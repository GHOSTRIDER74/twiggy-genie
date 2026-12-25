import { enter } from "./browser-session.js";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { appFor } from "../src/app.js";
import { mount } from "../src/chat.js";
import { store } from "../src/store.js";
import { createModel } from "../src/models.js";

const finalText = "Try the spicy Mysore Masala Dosa for a quick bite 🍽️";
const model = createModel(
  { GENIE_MODE: "hybrid", GEMINI_API_KEY: "mock", GROQ_API_KEY: "mock" },
  async (url) => {
    const primary = url.hostname === "generativelanguage.googleapis.com";
    const data = JSON.stringify({
      choices: [
        {
          delta: {
            content: primary ? "Discard this unfinished sentence" : finalText,
          },
        },
      ],
    });
    return new Response(
      "data: " + data + "\n\n" + (primary ? "" : "data: [DONE]\n\n"),
    );
  },
);
const db = store(":memory:");
const server = appFor(db, (app, db) => mount(app, db, model)).listen(
  0,
  "127.0.0.1",
);
await new Promise((r) => server.once("listening", r));
let browser;
try {
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL ?? "chrome",
    headless: true,
  });
  for (const reduced of [false, true]) {
    const page = await browser.newPage({
      viewport: reduced
        ? { width: 390, height: 844 }
        : { width: 1280, height: 840 },
      reducedMotion: reduced ? "reduce" : "no-preference",
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await enter(page, "http://127.0.0.1:" + server.address().port);
    await page.goto("http://127.0.0.1:" + server.address().port);
    await page.waitForSelector(".empty", { state: "attached" });
    await page.evaluate(() => {
      window.framesSeen = [];
      const watch = new MutationObserver(() => {
        const text = document.querySelector(".prose")?.textContent;
        if (text && text !== window.framesSeen.at(-1))
          window.framesSeen.push(text);
      });
      watch.observe(document.querySelector("#messages"), {
        childList: true,
        subtree: true,
      });
    });
    await page.fill("#input", "Show me spicy options under ₹300 in 30 minutes");
    await page.press("#input", "Enter");
    await page.waitForSelector(".reply:not(.generating) details");
    const updates = await page.evaluate(() => window.framesSeen);
    assert.equal(await page.textContent(".prose"), finalText);
    assert.equal(
      (await page.textContent(".reply summary")).split(", ").at(-1),
      "openai/gpt-oss-120b",
    );
    assert.match(await page.textContent(".trace"), /Retry/);
    assert.match(await page.textContent(".receipt"), /₹/);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    const valid = updates.filter((s) => finalText.startsWith(s));
    if (reduced) assert.deepEqual(valid, [finalText]);
    else assert.ok(valid.length >= 4);
    assert.deepEqual(errors, []);
    console.log(
      reduced ? "Mobile reduced motion" : "Desktop burst smoothing",
      valid.length,
      "distinct states",
    );
    await page.reload();
    await page.waitForSelector(".reply");
    assert.doesNotMatch(await page.textContent(".reply"), /Discard this/);
    assert.ok((await page.textContent(".reply")).includes(finalText));
    const remember = db.remember;
    db.remember = () => {
      throw Error("private storage diagnostics");
    };
    try {
      await page.fill(
        "#input",
        "Show me spicy options under ₹300 in 30 minutes",
      );
      await page.press("#input", "Enter");
      await page.waitForSelector(".reply:last-child:not(.generating) .receipt");
      const latest = await page.locator(".reply").last().innerText();
      assert.match(latest, /Reference [0-9a-f-]{36}/);
      assert.doesNotMatch(latest, /private storage diagnostics|Try the spicy/);
    } finally {
      db.remember = remember;
    }
    await page.close();
  }
} finally {
  await browser?.close();
  server.close();
  db.close();
}
