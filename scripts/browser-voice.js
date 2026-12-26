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
const app = appFor(db, mount, null);
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
let browser;
let orders = 0;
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
          if (!window.slowMic) setTimeout(() => this.onaudiostart?.());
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
            window.utterance = u;
            if (window.slowVoice) return;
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
    // Desktop keeps the chat beside Explore, so dictation may go on there.
    assert.equal(
      await page.getAttribute("#mic", "aria-pressed"),
      String(width > 820),
    );
    await page.click("#chatTab");
    if (width > 820) await page.click("#mic");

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

    // Hands-free: Genie speaks, then listens, and never does both at once.
    await page.evaluate(() => {
      window.broken = {};
      window.holding = false;
      window.takes = [];
      window.spoken = [];
    });
    await page.click("#reset");
    await page.click("#talk");
    const turn = async (words) => {
      const n = await page.evaluate(() => window.takes.length);
      if (words) {
        const replies = await page.locator(".reply").count();
        await hear(words);
        await page.click("#talkBar [data-act]");
        await page.locator(".reply:not(.generating)").nth(replies).waitFor();
        await page.waitForFunction((n) => window.takes.length > n, n);
      } else await page.waitForFunction(() => window.takes.length > 0);
      return page.evaluate(() => {
        const text = window.spoken
          .filter(Array.isArray)
          .map(([t]) => t)
          .join(" ");
        window.spoken = [];
        return text;
      });
    };
    await turn();
    assert.match(await turn("Clear cart."), /Cart cleared/);
    assert.match(
      await turn("Show me options under 300 rupees."),
      /One: .* rupees, \d+ minutes.*Which one would you like\?/,
    );
    assert.match(
      await turn("The second one."),
      /from .* rupees in total, about \d+ minutes\. Shall I place it\?/,
    );
    assert.equal(db.all("SELECT id FROM orders").length, orders);
    assert.match(await turn("Yes."), /Order placed/);
    assert.equal(db.all("SELECT id FROM orders").length, ++orders);
    await page.screenshot({ path: ".tmp/talk" + width + ".png" });
    // Two silences switch the microphone off.
    await page.click("#talkBar [data-act]");
    await page.waitForFunction(() => window.takes.length > 5);
    await page.click("#talkBar [data-act]");
    await page.waitForSelector("#talkBar", { state: "hidden" });

    // The labels follow what is really happening, not what was asked for.
    const state = () => page.textContent("#talkBar [data-state]");
    await page.evaluate(() => {
      window.takes = [];
      window.slowMic = window.slowVoice = true;
    });
    await page.click("#talk");
    assert.equal(await state(), "One moment");
    await page.evaluate(() => window.utterance.onstart());
    assert.equal(await state(), "Genie is speaking");
    await page.evaluate(() => window.utterance.onend());
    await page.waitForFunction(() => window.takes.length);
    assert.equal(await state(), "Opening the microphone");
    await page.evaluate(() => window.takes[0].onaudiostart());
    assert.equal(await state(), "Listening");
    await page.evaluate(() => (window.slowVoice = window.slowMic = false));
    // Finished words are sent without waiting for the recognizer to close.
    const sentBefore = await page.locator(".sent").count();
    await page.evaluate(() => (window.takes[0].stop = () => {}));
    const from = Date.now();
    await hear("Clear cart.");
    assert.equal(await state(), "Hearing you");
    await page.locator(".sent").nth(sentBefore).waitFor();
    assert.ok(Date.now() - from < 1200, "words took " + (Date.now() - from));
    await page.waitForFunction(() => window.takes.length > 1);
    await page.click("#talkBar [data-end]");

    // With Genie's own voice on, the page plays the server's audio. It hands
    // over to the device when the server has none.
    const lines = [];
    let quiet = false,
      release;
    app.locals.speech = async (text) => {
      lines.push(text);
      if (quiet) return;
      const piece = Buffer.alloc(24000 * 0.3 * 2 + 1);
      return {
        model: "stand-in",
        audio: (async function* () {
          yield piece;
          if (release) await release.wait;
          yield piece;
        })(),
      };
    };
    app.locals.speech.wait = () => (quiet ? 600000 : 0);
    await page.reload();
    await page.waitForSelector("#exploreTab:enabled");
    await page.click("#voiceSettings");
    await page.selectOption("[name=voice]", "genie");
    await page.click("#close");
    await page.evaluate(() => {
      window.spoken = [];
      window.takes = [];
    });
    await page.click("#talk");
    await turn();
    assert.equal(lines.at(-1), "Hi. What would you like to eat?");
    assert.equal(await turn("Clear cart."), "");
    assert.match(lines.at(-1), /empty|cleared/);
    // At normal speed it starts with the first piece, while the rest is still being made.
    await page.evaluate(() => (localStorage.voiceRate = 1));
    release = {};
    release.wait = new Promise((go) => (release.go = go));
    await hear("Show my cart.");
    await page.waitForSelector('#talkBar[data-phase="speaking"]');
    release.go();
    await page.waitForSelector('#talkBar[data-phase="listening"]');
    release = undefined;
    quiet = true;
    assert.match(
      await turn("Show me options under 300 rupees."),
      /Which one would you like\?/,
    );
    // It then stops asking for a while, so the device answers at once.
    const asked = lines.length;
    assert.match(await turn("Clear cart."), /cleared|empty/);
    assert.equal(lines.length, asked);
    await page.click("#talkBar [data-end]");
    delete app.locals.speech;
    assert.deepEqual(errors, []);
    console.log("Voice controls passed at", width);
    await page.close();
  }
} finally {
  await browser?.close();
  server.close();
  db.close();
}
