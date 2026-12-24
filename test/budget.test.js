import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { harness } from "../scripts/harness.js";
import { store } from "../src/store.js";
import { invoke } from "../src/commerce.js";
import { profile } from "../src/catalog.js";

const base = { city: "Bengaluru", diet: "veg", allergens: [] };
let api;
before(async () => (api = await harness()));
after(() => api.close());

test("evaluation profiles keep the ₹500 default and an explicit null removes the limit", () => {
  assert.equal(profile.parse(base).budget, 500);
  assert.equal(profile.parse({ ...base, budget: null }).budget, Infinity);
  for (const budget of [0, -1, 100001, "none"])
    assert.throws(() => profile.parse({ ...base, budget }));
});

test("without a limit a large cart still needs two approvals", async (t) => {
  const db = store(":memory:");
  t.after(() => db.close());
  const uid = db.authenticate(
    (await db.register(profile.parse({ ...base, budget: null }))).token,
  );
  const cart = invoke(db, uid, "add_to_cart", {
    dish_id: "D2101",
    quantity: 60,
  });
  assert.ok(cart.total > 2000);
  assert.equal(cart.budget, null);
  const { confirmation_id, requires_extra_confirmation } = invoke(
    db,
    uid,
    "preview_order",
    {},
  );
  assert.equal(requires_extra_confirmation, true);
  assert.throws(() => invoke(db, uid, "place_order", { confirmation_id }), {
    code: "CONFIRM_AGAIN",
  });
  const order = invoke(db, uid, "place_order", {
    confirmation_id,
    confirm_high_value: true,
  });
  assert.equal(order.budget, null);
});

test("chat without a limit orders, honours a spoken limit and never shows a broken amount", async () => {
  const u = await api.session({ ...base, budget: null });
  const seen = [];
  const say = async (text, conversation = "main") => {
    const r = await u.send(text, conversation);
    assert.notEqual(r.kind, "error", text);
    assert.doesNotMatch(r.text, /Infinity|null|NaN|undefined/, text);
    seen.push(r);
    return r;
  };
  await say("hello");
  assert.equal((await say("order 12 masala dosa")).kind, "preview");
  assert.equal((await say("yes")).kind, "challenge");
  assert.equal((await say("yes")).kind, "placed");
  const capped = await say("spicy options under ₹300", "capped");
  assert.equal(capped.kind, "options");
  for (const d of capped.cards.items) assert.ok(d.price <= 300);
  for (const [i, text] of [
    "What if I increase my budget to 1000?",
    "chicken biryani",
    "pizza",
    "two sushi rolls",
    "kadai paneer and masala dosa",
    "paneer and unicorn",
    "I'm ordering lunch for myself and my friend",
    "What should I eat right now?",
    "order 40 paneer from Sweet Corner 85",
    "gulab jamun for 5 people",
    "group order",
  ].entries())
    await say(text, "c" + i);
  await say("We have 500 rupees together", "c6");
  await say("He likes spicy food but I don't", "c6");
  await say("Find both", "c6");
  await say("why", "c7");
});
