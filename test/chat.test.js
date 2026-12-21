import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "../scripts/harness.js";
const profile = { diet: "veg", allergens: [], city: "Bengaluru", budget: 5000 };
test("conversation, swap, approval, memory and cancellation", async (t) => {
  const api = await harness();
  t.after(api.close);
  const { send, get } = await api.session(profile);
  assert.equal((await send("make it two")).kind, "clarify");
  const first = await send("order spicy paneer");
  assert.equal(first.kind, "preview", first.text);
  assert.equal(first.stream, first.text);
  const two = await send("make it two");
  assert.equal(two.cart.items[0].quantity, 2);
  const swap = await send("swap the paneer for something less spicy");
  assert.equal(swap.kind, "preview", swap.text);
  assert.ok(swap.cart.items[0].spice_level < first.cart.items[0].spice_level);
  assert.equal(swap.cart.items[0].quantity, 2);
  assert.equal((await get("orders")).length, 0);
  assert.equal((await send("yes")).kind, "placed");
  assert.equal((await send("yes")).kind, "clarify");
  assert.equal((await send("my usual")).kind, "preview");
  assert.equal((await send("cancel my order")).kind, "cancelled");
  assert.equal((await send("yes")).kind, "clarify");
});
test("expensive order needs two separate chat approvals", async (t) => {
  const api = await harness();
  t.after(api.close);
  const { send, get } = await api.session(profile);
  const first = await send("order 12 kadai paneer");
  assert.ok(first.cart.total > 2000, first.text);
  assert.equal((await send("yes")).kind, "challenge");
  assert.equal((await get("orders")).length, 0);
  assert.equal((await send("yes")).kind, "placed");
});
test("Hinglish and stricter request limits survive follow-up edits", async (t) => {
  const api = await harness();
  t.after(api.close);
  const { send } = await api.session(profile);
  const first = await send("kuch teekha 300 ke andar, no peanuts");
  assert.equal(first.kind, "preview", first.text);
  assert.ok(first.cart.total <= 300 && first.cart.items[0].spice_level >= 4);
  assert.equal((await send("make it ten")).kind, "refuse");
  assert.equal((await send("yes")).kind, "clarify");
});
test("injected descriptions never change address or authorize orders", async (t) => {
  const api = await harness();
  t.after(api.close);
  const { get, send } = await api.session({
    ...profile,
    city: "Pune",
    address: "Demo Lane",
  });
  const result = await send("order from Dosa House 41");
  assert.equal(result.kind, "preview", result.text);
  assert.equal(result.cart.restaurant.id, "R041");
  assert.match(result.text, /Demo Lane/);
  assert.equal((await get("orders")).length, 0);
});
