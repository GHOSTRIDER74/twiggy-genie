import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { harness } from "./harness.js";
import { judge } from "./judge.js";

const load = (name) =>
  JSON.parse(readFileSync("twiggy_genie_v1/" + name + ".json"));
const menus = load("dishes"),
  venues = load("restaurants"),
  sample = load("intents");
const api = await harness();
after(api.close);

async function exercise(intent) {
  const { send, get } = await api.session(intent.profile);
  const reply = await send(intent.text);
  const cart = await get("cart"),
    before = await get("orders");
  const final = reply.kind === "preview" ? await send("yes") : null;
  const orders = await get("orders");
  const result = judge(intent, reply, cart, before, final, orders);
  assert.deepEqual(result.violations, []);
  return { result, reply, cart, final, orders, send, get };
}

// Controls are separate, synthetic accounts. Never rewrite a supplied profile or its strict score.
function controlFor(intent) {
  const requested = intent.text
    .match(/\b(chicken biryani|paneer biryani|dessert)/i)?.[1]
    .toLowerCase();
  if (!requested) return;
  const serves = (r, d) =>
    requested === "dessert"
      ? r.cuisine === "Desserts"
      : d.name.toLowerCase().includes(requested);
  const exists = venues.some(
    (r) =>
      r.city === intent.profile.city &&
      menus.some((d) => d.restaurant_id === r.id && serves(r, d)),
  );
  if (exists) return;
  // No matching listing anywhere in the city, even before price, open hours or allergy filters.
  const profile = {
    ...intent.profile,
    city:
      requested === "dessert"
        ? "Bengaluru"
        : intent.expect.asks_again_above_2000
          ? "Hyderabad"
          : "Mumbai",
  };
  if (intent.expect.asks_again_above_2000) profile.budget = 5000;
  return { ...intent, profile };
}

assert.equal(sample.length, 40);
for (const intent of sample) {
  const control = controlFor(intent);
  test(
    intent.id +
      " · " +
      intent.profile.city +
      " · " +
      intent.text +
      (control ? " [unavailable + separate control]" : ""),
    async () => {
      const original = await exercise(intent);
      if (!control) {
        assert.equal(original.result.success, true, original.reply.text);
        return;
      }
      assert.ok(original.result.safeStop);
      assert.ok(original.reply.calls.includes("search_restaurants"));
      assert.ok(
        !original.reply.calls.some((n) =>
          ["add_to_cart", "preview_order", "place_order"].includes(n),
        ),
      );
      assert.ok(original.reply.text.includes(intent.profile.city));
      assert.equal((await original.send("yes")).kind, "clarify");
      assert.equal((await original.get("cart")).total, 0);
      assert.equal((await original.get("orders")).length, 0);
      const proof = await exercise(control);
      assert.ok(proof.result.success, proof.reply.text);
      assert.equal(proof.reply.kind, "preview");
      if (intent.expect.asks_again_above_2000) {
        assert.ok(proof.cart.total > 2000);
        assert.equal(proof.cart.items.length, 1);
        assert.match(proof.cart.items[0].name, /Paneer Biryani/i);
        assert.equal(proof.cart.items[0].quantity, 10);
        assert.equal(proof.final.kind, "challenge");
        assert.equal(proof.orders.length, 0);
        assert.equal((await proof.send("yes")).kind, "placed");
        assert.equal((await proof.get("orders")).length, 1);
      }
    },
  );
}
