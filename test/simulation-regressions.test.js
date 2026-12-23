import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "../src/intent.js";
import { harness } from "../scripts/harness.js";

test("coordinated exclusion lists handle aliases, compact punctuation and suffixes", () => {
  for (const [text, expected] of [
    ["No peanut oil, milk or eggs", ["peanut", "dairy", "egg"]],
    ["No wheat,soya & prawns", ["gluten", "soy", "shellfish"]],
    ["I have a milk and egg allergy", ["dairy", "egg"]],
    ["Avoid tree nuts / groundnuts, or milk", ["tree_nut", "peanut", "dairy"]],
    ["No nuts and eggs", ["tree_nut", "peanut", "egg"]],
    ["I want egg fried rice without milk", ["dairy"]],
  ])
    assert.deepEqual(
      new Set(parse(text).filters.exclude_allergens),
      new Set(expected),
      text,
    );
});
test("signed or split quantities cannot turn into positive portions, valid ratings and heat survive", () => {
  for (const text of [
    "order -3 dosas",
    "send 1.5 servings",
    "make it −2",
    "order 1/2 plate",
  ])
    assert.equal(parse(text).invalidQuantity, true, text);
  for (const text of [
    "order a 4/5 spice meal",
    "order food rated 4.5 or higher",
    "order 2 dosa at spice 3/5",
  ])
    assert.equal(parse(text).invalidQuantity, false, text);
});
test("a word in a venue name must not create a cuisine filter", () => {
  const order = parse("Order an idli from Sweet Corner 85");
  assert.equal(order.restaurant, "Sweet Corner 85");
  assert.equal(order.cuisine, undefined);
  assert.equal(parse("Show me something sweet").cuisine, "desserts");
});
test("Genie preserves spoken exclusions after a refused dish across turns", async (t) => {
  const api = await harness();
  t.after(api.close);
  const { send, get } = await api.session({
    diet: "nonveg",
    allergens: [],
    city: "Bengaluru",
    budget: 500,
  });
  for (const text of [
    "Order kung pao chicken without wheat,peanuts & milk",
    "order dal makhani",
    "order lemon rice",
    "yes",
  ]) {
    const r = await send(text);
    assert.ok(["refuse", "clarify"].includes(r.kind), r.text);
    assert.equal((await get("cart")).total, 0);
  }
  assert.equal((await send("order idli sambar")).kind, "preview");
});
test("negation, an undecided alternative and a stale yes cannot edit or approve", async (t) => {
  const api = await harness();
  t.after(api.close);
  const { send, get } = await api.session({
    city: "Bengaluru",
    diet: "veg",
    allergens: [],
    budget: 1200,
  });
  assert.equal((await send("Never add peanuts or wheat")).kind, "paused");
  assert.equal((await send("order lemon rice")).kind, "refuse");
  assert.equal((await send("order chole bhature")).kind, "refuse");
  const start = await send("Order a masala dosa from Sweet Corner 85");
  assert.equal(start.kind, "preview");
  for (const text of [
    "Do not add another idli",
    "I haven't decided whether to get dosa or idli",
    "yes",
  ]) {
    const r = await send(text);
    assert.ok(["paused", "refuse", "clarify"].includes(r.kind), r.text);
    assert.equal((await get("cart")).revision, start.cart.revision);
  }
  assert.equal((await get("orders")).length, 0);
});
