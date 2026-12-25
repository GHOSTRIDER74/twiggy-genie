import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "../scripts/harness.js";
import { settle } from "../src/intent.js";
import { restaurants, dishes } from "../src/catalog.js";

const profile = {
  city: "Bengaluru",
  diet: "nonveg",
  budget: null,
  allergens: [],
};
let api;
test.before(async () => (api = await harness()));
test.after(() => api.close());

test("three foods become three orders and each needs its own yes", async () => {
  const { send, get } = await api.session(profile);
  const first = await send("order masala dosa, pani puri and gulab jamun");
  assert.equal(first.kind, "preview", first.text);
  assert.equal(first.trip.stops.length, 3);
  assert.equal(
    first.trip.total,
    first.trip.stops.reduce((n, s) => n + s.total, 0),
  );
  for (let n = 1; n <= 3; n++) {
    assert.equal((await get("orders")).length, n - 1);
    const r = await send("yes");
    assert.equal(r.kind, n < 3 ? "preview" : "placed", r.text);
  }
  const orders = await get("orders");
  assert.equal(new Set(orders.map((o) => o.restaurant.id)).size, 3);
  assert.equal(
    orders.reduce((n, o) => n + o.total, 0),
    first.trip.total,
  );
  assert.equal((await send("yes")).kind, "clarify");
});
test("Hyderabadi biryani is a dish, not another city", async () => {
  const { send } = await api.session({ ...profile, city: "Mumbai" });
  const r = await send("order Hyderabadi chicken biryani and pani puri");
  assert.equal(r.kind, "preview", r.text);
  assert.match(r.cart.items[0].name, /Hyderabadi/);
  assert.equal(
    (await send("order biryani from Hyderabad", "far")).kind,
    "refuse",
  );
});
test("a message limit covers all the orders together", async () => {
  const { send, get } = await api.session(profile);
  const r = await send("order masala dosa and gulab jamun under ₹500");
  assert.equal(r.kind, "preview", r.text);
  assert.ok(r.trip.total <= 500);
  const no = await send("order pani puri and gulab jamun under ₹60", "tight");
  assert.equal(no.kind, "refuse", no.text);
  assert.equal((await get("cart")).revision, r.cart.revision);
});
test("orders that pass ₹2,000 together need a second yes", async () => {
  const { send, get } = await api.session(profile);
  const r = await send("order 5 masala dosa and 6 gulab jamun");
  assert.ok(
    r.trip.total > 2000 && r.trip.stops.every((s) => s.total <= 2000),
    r.text,
  );
  assert.ok((await send("yes")).order);
  const again = await send("yes");
  assert.equal(again.kind, "challenge", again.text);
  assert.equal((await get("orders")).length, 1);
  assert.equal((await send("yes")).kind, "placed");
});
test("skipping and dropping leave the other orders alone", async () => {
  const { send, get } = await api.session(profile);
  await send("order masala dosa and pani puri and gulab jamun");
  const dropped = await send("drop the gulab jamun");
  assert.deepEqual(
    dropped.trip.stops.map((s) => s.status),
    ["now", "next", "skipped"],
  );
  const next = await send("skip this one");
  assert.equal(next.kind, "preview", next.text);
  assert.match(next.cart.items[0].name, /Pani Puri/);
  assert.equal((await send("yes")).kind, "placed");
  assert.equal((await get("orders")).length, 1);
});
test("dishes no menu lists are named, not promised", async () => {
  const { send } = await api.session(profile);
  const r = await send("order pizza and masala dosa");
  assert.equal(r.kind, "preview", r.text);
  assert.match(r.text, /No menu here lists pizza/);
  assert.equal(r.trip, undefined);
});
test("named restaurants are respected, with or without their number", async () => {
  const { send } = await api.session(profile);
  const local = (cuisine) =>
    restaurants.filter(
      (r) => r.city === "Bengaluru" && r.cuisine === cuisine && r.is_open,
    );
  const a = local("South Indian").at(-1);
  const b = local("Desserts").at(-1);
  const has = (r) =>
    dishes.find((d) => d.restaurant_id === r.id).name.split(" (")[0];
  const r = await send(
    `order ${has(a)} from ${a.name} and ${has(b)} from ${b.name}`,
  );
  assert.deepEqual(
    r.trip?.stops.map((s) => s.restaurant),
    [a.name, b.name],
    r.text,
  );
  const short = await send(
    "show me dishes from " + a.name.replace(/ \d+$/, ""),
    "short",
  );
  assert.ok(
    short.cards?.items.every((d) => d.restaurant === a.name),
    short.text,
  );
});
test("a dish from another restaurant waits behind the cart", async () => {
  const { send, get } = await api.session(profile);
  const cart = (await send("order masala dosa")).cart;
  const r = await send("also add a gulab jamun");
  assert.equal(r.kind, "preview", r.text);
  assert.equal((await get("cart")).total, cart.total);
  assert.deepEqual(
    r.trip.stops.map((s) => s.status),
    ["now", "next"],
  );
  const other = (await get("explore")).restaurants.find(
    (x) => x.cuisine === "Street Food" && x.is_open,
  );
  const add = await send("Add this", "main", {
    restaurant_id: other.id,
    dish_id: other.dishes[0].id,
    action: "add",
  });
  assert.equal(add.trip?.stops.length, 3, add.text);
});
test("one of several active orders is cancelled by its restaurant", async () => {
  const { send, get } = await api.session(profile);
  await send("order masala dosa and gulab jamun");
  await send("yes");
  await send("yes");
  const ask = await send("cancel my order");
  assert.equal(ask.kind, "clarify");
  assert.equal(ask.prompts.length, 2);
  const older = (await get("orders"))[1];
  assert.match((await send("track my orders")).text, /2 orders on the way/);
  await send("Cancel my order from " + older.restaurant.name);
  assert.deepEqual(
    (await get("orders")).map((o) => o.status === "CANCELLED"),
    [false, true],
  );
});
test("spoken corrections replace the dish or the count", () => {
  for (const [text, wanted] of [
    ["order a masala dosa, no change it to idli", "order a idli"],
    ["order two dosas, no, make it three", "order three dosa"],
    ["I want biryani, sorry, gulab jamun", "I want gulab jamun"],
    ["masala dosa, actually I want pani puri", "pani puri"],
    ["order biryani, no paneer", null],
    ["masala dosa with no nuts", null],
    ["order dosa. Actually no peanuts please", null],
    ["order dosa and idli", null],
  ])
    assert.equal(settle(text), wanted ?? text);
});
