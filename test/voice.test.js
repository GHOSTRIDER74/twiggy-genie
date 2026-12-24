import { test } from "node:test";
import assert from "node:assert/strict";
import { joinSpeech, speakable, rankVoices } from "../public/voice.js";
import { parse } from "../src/intent.js";

test("a second dictation adds to the first instead of replacing it", () => {
  const first = joinSpeech("", " I would like to order idly. ");
  assert.equal(
    joinSpeech(first, "And also a sweet dish."),
    "I would like to order idly. And also a sweet dish.",
  );
  assert.equal(joinSpeech("typed text ", "  "), "typed text ");
  assert.equal(joinSpeech("x".repeat(598), "too long").length, 600);
});

test("spoken replies expand prices, times and list numbers", () => {
  assert.deepEqual(
    speakable(
      "Try this 🍽️\n\n1. Masala Dosa (Large) · Sweet Corner 85 · ₹1,272 · 17 min\n1 × Pav Bhaji (₹114), spice 4/5. Say “yes” to place this order.",
    ),
    [
      "Try this",
      "Option 1: Masala Dosa (Large), Sweet Corner 85, 1272 rupees, 17 minutes",
      "1 Pav Bhaji (114 rupees), spice 4 out of 5.",
      "Say yes to place this order.",
    ],
  );
  assert.deepEqual(speakable("For ₹272, today."), ["For 272 rupees, today."]);
  assert.deepEqual(speakable("Salt & Pepper <hot>"), ["Salt and Pepper hot"]);
  assert.deepEqual(speakable(" \n🍛 "), []);
});

test("natural Indian English voices rank first and other languages are left out", () => {
  const names = rankVoices([
    { name: "Microsoft David - English (United States)", lang: "en-US" },
    { name: "Google हिन्दी", lang: "hi-IN" },
    { name: "Microsoft Heera - English (India)", lang: "en-IN" },
    { name: "Google UK English Female", lang: "en-GB" },
    { name: "Microsoft Aria Online (Natural)", lang: "en-US" },
    { name: "Microsoft Neerja Online (Natural)", lang: "en-IN" },
  ]).map((v) => v.name.split(" ")[1]);
  assert.deepEqual(names, ["Neerja", "Aria", "UK", "Heera", "David"]);
});

test("the browser's spelling of idli finds the same dish", () => {
  assert.deepEqual(parse("order idly", {}), parse("order idli", {}));
});
