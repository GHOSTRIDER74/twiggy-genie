import { test } from "node:test";
import assert from "node:assert/strict";
import {
  joinSpeech,
  rankVoices,
  speakable,
  spokenReply,
} from "../public/voice.js";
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

test("a spoken preview names the dish, place, total and time before asking", () => {
  const said = spokenReply({
    kind: "preview",
    text: "Order placed at Sweet Corner 85 for ₹272. I’ll keep you updated here.\n\nOrder 2 of 2. 1 × Pani Puri (Special) (₹92) from Urban Junction 109. ₹92 total · 25 min to 12 Demo Street. Say “yes” to place this order, or tell me what to change.",
    cart: {
      items: [{ name: "Pani Puri (Special)", quantity: 1 }],
      restaurant: { name: "Urban Junction 109" },
      total: 92,
      eta_minutes: 25,
    },
  });
  assert.match(said, /Order placed at Sweet Corner/);
  assert.match(
    said,
    /Order 2 of 2\. 1 Pani Puri from Urban Junction\. ₹92 in total, about 25 min\.\nShall I place it\?$/,
  );
  assert.doesNotMatch(said, /Demo Street/);
});

test("spoken picks are numbered so “the second one” works", () => {
  const dish = (name, price) => ({
    name,
    price,
    restaurant: "Chaat Hub 1",
    eta_minutes: 20,
  });
  const said = spokenReply({
    kind: "options",
    text: "…",
    cards: {
      quantity: 2,
      lead: "Hot-day ideas.",
      items: [dish("Idli Sambar (Combo)", 100), dish("Rasmalai", 50)],
    },
  });
  assert.match(said, /^Hot-day ideas\.\nOne: Idli Sambar from Chaat Hub, ₹200/);
  assert.match(said, /\nTwo: Rasmalai .*₹100.*\nWhich one would you like\?$/);
  assert.equal(spokenReply({ kind: "refuse", text: "No." }), "No.");
});
