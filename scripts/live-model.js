import { harness } from "./harness.js";
import { createModel } from "../src/models.js";
import assert from "node:assert/strict";
const model = createModel(process.env);
assert.ok(model, "Configure a Genie model");
const app = await harness(model);
try {
  const { send, get } = await app.session({
    city: "Bengaluru",
    diet: "veg",
    budget: 800,
    allergens: ["peanut"],
  });
  const prompts = [
    ["Show me spicy options under ₹300 in 30 minutes, no peanuts", "options"],
    ["Which one gets here fastest?", "compare"],
    ["Which is the spiciest?", "compare"],
    ["the second one", "preview"],
    ["make it ten", "refuse"],
    ["yes", "clarify"],
    ["clear cart", "empty"],
    [
      "I fancy a crispy fermented South-style crepe stuffed with potato",
      "options",
    ],
  ];
  const results = [];
  for (const [text, expected] of prompts) {
    const start = performance.now();
    const r = await send(text);
    const ms = Math.round(performance.now() - start);
    console.log({
      text,
      expected,
      kind: r.kind,
      ms,
      model: r.model,
      tokens: r.tokens,
      reply: r.text,
    });
    results.push({ text, expected, kind: r.kind, ms, deltas: r.tokens });
    assert.equal(r.kind, expected);
    if (["options", "compare", "preview"].includes(expected)) {
      assert.ok(!r.fallback && r.tokens > 0);
      assert.equal(r.stream, r.text);
    }
    if (text.includes("fastest")) {
      assert.match(r.text, /Option 1 has the fastest delivery/);
      assert.doesNotMatch(r.text, /spiciest/i);
    }
    if (text.includes("spiciest"))
      assert.match(r.text, /All options tie for highest spice level/);
    if (text.includes("crepe")) {
      assert.match(r.text, /dosa/i);
      assert.match(r.search.dish, /dosa/i);
    }
    if (text === "the second one")
      assert.ok(
        r.cart.total <= 300 &&
          r.cart.eta_minutes <= 30 &&
          r.cart.items[0].spice_level >= 4 &&
          !r.cart.items[0].allergens.includes("peanut"),
      );
  }
  assert.equal((await get("orders")).length, 0);
  console.log("Live model passed", model.model, results.length);
} finally {
  app.close();
}
