import { enter } from "./browser-session.js";
import { chromium } from "playwright-core";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { store } from "../src/store.js";
import { appFor } from "../src/app.js";
import { mount } from "../src/chat.js";

// Drives the real page with stand-ins for the microphone and speaker.
const db = store(":memory:");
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
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      reducedMotion: width === 390 ? "reduce" : "no-preference",
    });
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.addInitScript(() => {
      window.takes = [];
      window.spoken = [];
      window.SpeechRecognition = window.webkitSpeechRecognition = class {
        heard = [];
        start() {
          window.takes.push(this);
        }
        hear(text, isFinal) {
          if (this.heard.at(-1)?.isFinal === false) this.heard.pop();
          this.heard.push({ isFinal, 0: { transcript: text } });
          this.onspeechstart?.();
          this.onresult({ results: this.heard });
        }
        stop() {
          this.onend();
        }
        abort() {
          this.onerror({ error: "aborted" });
          this.onend();
        }
        fail(error) {
          this.onerror({ error });
          this.onend();
        }
      };
      const voices = [
        {
          name: "Plain",
          lang: "en-US",
          voiceURI: "plain",
          localService: true,
        },
        { name: "Neerja (Natural)", lang: "en-IN", voiceURI: "neerja" },
      ];
      window.SpeechSynthesisUtterance = class {
        constructor(text) {
          this.text = text;
        }
      };
      Object.defineProperty(window, "speechSynthesis", {
        value: {
          getVoices: () => voices,
          resume() {},
          get speaking() {
            return window.playing;
          },
          cancel() {
            window.playing = false;
            window.spoken.push("cancel");
          },
          speak(u) {
            window.playing = true;
            // A failing voice either reports an error or never starts.
            const failure = window.broken?.[u.voice?.voiceURI];
            if (failure === "silent") return;
            if (failure) return setTimeout(() => u.onerror({ error: failure }));
            window.spoken.push([u.text, u.voice?.voiceURI, u.rate]);
            setTimeout(() => {
              u.onstart();
              if (!window.holding) u.onend();
            });
          },
        },
      });
    });
    await enter(page, "http://127.0.0.1:" + server.address().port);
    await page.goto("http://127.0.0.1:" + server.address().port);
    await page.waitForSelector("#exploreTab:enabled");
    const box = () => page.inputValue("#input");
    const hear = (text, final = true) =>
      page.evaluate(([t, f]) => window.takes.at(-1).hear(t, f), [text, final]);
    const listening = () => page.isVisible("#listening");

    await page.click("#mic");
    assert.ok(await listening());
    assert.equal(await page.getAttribute("#mic", "aria-pressed"), "true");
    await hear("I would like", false);
    assert.equal(await box(), "I would like");
    await hear("I would like to order idly.");
    await page.click("#mic");
    assert.ok(!(await listening()));

    // The reported bug: a second take used to erase the first.
    await page.click("#mic");
    await hear("And also a sweet dish.");
    const both = "I would like to order idly. And also a sweet dish.";
    assert.equal(await box(), both);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({ path: ".tmp/voice" + width + ".png" });

    // A correction typed while listening stays, and later speech follows it.
    await page.fill("#input", "Masala dosa");
    await hear("for two.");
    assert.equal(await box(), "Masala dosa for two.");
    await page.keyboard.press("Escape");
    assert.equal(await box(), "I would like to order idly.");
    assert.ok(!(await listening()));

    // Sending ends dictation, and a late result cannot refill the box.
    await page.fill("#input", "Order a");
    await page.click("#mic");
    await hear("masala dosa");
    await page.click("#send");
    await hear("ghost words");
    assert.equal(await box(), "");
    assert.ok(!(await listening()));
    assert.match(await page.textContent(".sent"), /^Order a masala dosa$/);
    await page.waitForSelector(".reply:not(.generating)");

    await page.click("#mic");
    await page.click("#exploreTab");
    assert.equal(await page.getAttribute("#mic", "aria-pressed"), "false");
    await page.click("#chatTab");

    await page.click("#mic");
    await page.evaluate(() => window.takes.at(-1).fail("not-allowed"));
    assert.match(await page.textContent("#notice"), /access is blocked/);
    assert.ok(!(await listening()));

    await page.click("#speech");
    await page.click("#voiceSettings");
    assert.equal(await page.inputValue("[name=voice]"), "neerja");
    assert.equal(await page.inputValue("[name=rate]"), "1.2");
    await page.screenshot({ path: ".tmp/voice-settings" + width + ".png" });
    await page.selectOption("[name=voice]", "plain");
    await page.selectOption("[name=rate]", "1.4");
    await page.click("#close");
    await page.evaluate(() => (window.spoken = []));
    await page.fill("#input", "Show me options under ₹300");
    await page.press("#input", "Enter");
    await page.waitForSelector(".reply:last-child:not(.generating)");
    const said = (await page.evaluate(() => window.spoken)).filter(
      Array.isArray,
    );
    assert.ok(said.some(([text]) => /\d rupees/.test(text)));
    assert.ok(
      said.every(([, voice, rate]) => voice === "plain" && rate === 1.4),
    );
    // The choice survives a reload, and a failing voice hands over mid-reply.
    await page.reload();
    await page.waitForSelector("#exploreTab:enabled");
    assert.equal(await page.getAttribute("#speech", "aria-pressed"), "true");
    await page.evaluate(
      (failure) => {
        localStorage.voice = "neerja";
        window.broken = { neerja: failure };
        window.holding = true;
      },
      width === 390 ? "silent" : "network",
    );
    await page.fill("#input", "Show me options under ₹300");
    await page.press("#input", "Enter");
    await page.waitForFunction(() => window.spoken.some(Array.isArray));
    assert.match(
      await page.textContent("#notice"),
      /Neerja .* isn’t responding. Trying Plain/,
    );
    const rescued = await page.evaluate(() => window.spoken);
    assert.ok(
      rescued.filter(Array.isArray).every(([, uri]) => uri === "plain"),
    );
    // Starting the microphone silences Genie.
    await page.click("#mic");
    assert.equal(await page.evaluate(() => window.spoken.at(-1)), "cancel");
    assert.deepEqual(errors, []);
    console.log("Voice controls passed at", width);
    await page.close();
  }
} finally {
  await browser?.close();
  server.close();
  db.close();
}
