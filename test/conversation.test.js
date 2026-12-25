import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "../scripts/harness.js";
const profile = {
  city: "Bengaluru",
  diet: "veg",
  budget: 1200,
  allergens: ["peanut"],
};
async function session(t) {
  const api = await harness();
  t.after(api.close);
  return api.session(profile);
}
const prompt = "Show me spicy options under ₹300 in 30 minutes, no peanuts";
test("a Hinglish comparison keeps the winning option through a reference and asks on ties", async (t) => {
  const { send, get } = await session(t);
  const choices = await send(prompt);
  const tie = await send("Which is the spiciest?");
  assert.match(tie.text, /All options tie/);
  assert.equal((await send("take that one")).kind, "clarify");
  assert.equal((await get("cart")).total, 0);
  const ranked = await send("Kaunsa sabse jaldi aayega?");
  assert.match(ranked.text, /Option 1 has the fastest/);
  const pick = await send("wahi wala");
  assert.equal(pick.cart.items[0].name, choices.options[0]);
  assert.equal(pick.kind, "preview");
  assert.equal((await get("orders")).length, 0);
});
test("details and quantity quotes stay read-only, rechecking the total when selected", async (t) => {
  const { send, get } = await session(t);
  const choices = await send(prompt);
  const details = await send("tell me more about the second one");
  assert.equal(details.kind, "details");
  assert.ok(details.text.includes(choices.options[1]));
  assert.match(details.text, /allergens/);
  const quote = await send("How much for two of the second one?");
  assert.equal(quote.kind, "quote");
  assert.match(quote.text, /exceed/);
  assert.equal((await send("go with that")).kind, "refuse");
  assert.equal((await get("cart")).total, 0);
  const r = await send("doosra wala");
  assert.equal(r.cart.items[0].name, choices.options[1]);
  assert.equal((await send("how spicy is it?")).kind, "details");
  assert.equal((await send("yes")).kind, "clarify");
  assert.equal((await get("orders")).length, 0);
});
test("refinements preserve the dish family and quantities, then stale references fail closed", async (t) => {
  const { send, get } = await session(t);
  const first = await send("show me two dosa options");
  assert.equal(first.kind, "options");
  const refined = await send("only under ₹420");
  assert.equal(refined.kind, "options", refined.text);
  assert.ok(refined.options.every((x) => /dosa/i.test(x)));
  await send("tell me about option 1");
  await send("order a dosa", "other");
  const cart = await get("cart");
  assert.equal((await send("take that one")).kind, "clarify");
  assert.deepEqual(await get("cart"), cart);
});
test("questions about two dishes and conditional approvals have no side effects", async (t) => {
  const { send, get } = await session(t);
  assert.equal(
    (await send("Do you have masala dosa and idli sambar?")).kind,
    "clarify",
  );
  assert.equal((await get("cart")).total, 0);
  const preview = await send("order a dosa");
  assert.equal(
    (await send("yes but only if paneer is included")).kind,
    "clarify",
  );
  assert.deepEqual(await get("cart"), preview.cart);
  assert.equal((await send("yes")).kind, "clarify");
});
test("foods no single restaurant sells become linked orders with a yes each", async (t) => {
  const api = await harness();
  t.after(api.close);
  const fresh = () => api.session({ ...profile, allergens: [], budget: 500 });
  for (const text of [
    "I would like to order some idli. And also recommend me some sweets.",
    "I would like to order idly. And along with that, I would also like to order a sweet dish.",
    "I would like to order idli and gulab jamun",
    "order idli plus some sweets, under ₹400",
  ]) {
    const { send, get } = await fresh();
    const r = await send(text);
    assert.equal(r.kind, "preview", text + ": " + r.text);
    assert.match(r.cart.items[0].name, /idli/i);
    assert.match(
      r.text,
      /takes 2 orders.*\n1\. Idli.*\n2\. (?:sweets|gulab jamun)/i,
    );
    assert.equal(r.trip.stops.length, 2);
    assert.equal((await get("orders")).length, 0);
    let next = await send("yes");
    assert.ok(next.order, next.text);
    assert.equal((await get("orders")).length, 1);
    if (next.kind === "options") next = await send("the first one");
    assert.equal(next.kind, "preview", next.text);
    assert.match(next.text, /Order 2 of 2/);
    const last = await send("yes");
    assert.equal(last.kind, "placed", last.text);
    assert.match(last.text, /all 2 orders/);
    assert.equal((await get("orders")).length, 2);
  }
});
test("splitting a request keeps its limits, exclusions and same-restaurant dishes", async (t) => {
  const api = await harness();
  t.after(api.close);
  const session = () => api.session({ ...profile, allergens: [], budget: 900 });
  const limited = await (
    await session()
  ).send("order idli and some sweets under ₹300 without nuts");
  assert.equal(limited.kind, "preview", limited.text);
  assert.ok(limited.cart.total <= 300);
  assert.ok(!limited.cart.items.some((d) => /nut/.test(d.allergens)));
  const together = await (
    await session()
  ).send("I would like idli and medu vada");
  assert.equal(together.kind, "preview", together.text);
  assert.equal(together.cart.items.length, 2);
  assert.doesNotMatch(together.text, /takes \d orders/);
  const either = await (await session()).send("order dosa or sweets");
  assert.equal(either.kind, "clarify", either.text);
  const three = await (
    await session()
  ).send("order idli and medu vada and some sweets");
  assert.equal(three.cart.items.length, 2, three.text);
  assert.match(three.text, /takes 2 orders[^]*2\. sweets/);
  for (const text of [
    "order idli and no sweets",
    "masala dosa with no nuts and seafood",
    "order idli from Chaat Hub 1 and make it quick",
    "something light and healthy",
  ])
    assert.doesNotMatch(
      (await (await session()).send(text)).text,
      /takes \d orders/,
      text,
    );
});
