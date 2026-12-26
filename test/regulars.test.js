import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "../scripts/harness.js";

const profile = {
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
  budget: 1000,
};
const setup = async (t) => {
  const api = await harness();
  t.after(api.close);
  const session = await api.session(profile);
  const place = async (text) => {
    await session.send(text);
    assert.equal((await session.send("yes")).kind, "placed", text);
  };
  return { ...session, place };
};

test("a first-time diner is told they have no regular yet", async (t) => {
  const { send, get } = await setup(t);
  for (const text of [
    "order my usual",
    "order me my regular",
    "order my favourite",
    "what are my favorite orders?",
    "my favourites",
    "what did I order before?",
    "mera favourite order karo",
  ]) {
    const r = await send(text);
    assert.equal(r.kind, "clarify", text);
    assert.match(r.text, /don’t have a regular yet.*first order/, text);
    assert.equal(r.cart.items.length, 0, text);
  }
  await send("remember I love masala dosa");
  const r = await send("order my favourite");
  assert.match(r.text, /You told me you like Masala Dosa/);
  assert.equal((await send("yes")).kind, "clarify");
  assert.equal((await get("orders")).length, 0);
});

test("one repeated basket is previewed, and still needs a yes", async (t) => {
  const { send, get, place } = await setup(t);
  await place("order 2 masala dosa");
  await place("order gulab jamun");
  await place("order 2 masala dosa");
  const r = await send("order me my regular");
  assert.equal(r.kind, "preview", r.text);
  assert.match(r.text, /^Here’s your regular\. You’ve ordered it 2 times\./);
  assert.deepEqual(
    r.cart.items.map((d) => [d.name.split(" (")[0], d.quantity]),
    [["Masala Dosa", 2]],
  );
  assert.equal((await get("orders")).length, 3);
});

test("several regulars are listed, and a number repeats that basket", async (t) => {
  const { send, get, place } = await setup(t);
  for (const text of ["order 2 masala dosa", "order gulab jamun"]) {
    await place(text);
    await place(text);
  }
  await place("order gulab jamun");
  await place("order idli");
  const r = await send("order my favorite");
  assert.equal(r.kind, "clarify", r.text);
  assert.match(
    r.text,
    /regular orders\.\n1\. Gulab Jamun from .+, ordered 3 times\n2\. 2 Masala Dosa from .+, ordered 2 times\n/,
  );
  assert.doesNotMatch(r.text, /Idli/);
  assert.equal(r.cart.items.length, 0);
  assert.equal((await send("yes")).kind, "clarify");
  await send("my regular");
  const picked = await send(r.prompts[1]);
  assert.equal(picked.kind, "preview", picked.text);
  assert.equal(picked.cart.items[0].quantity, 2);
  assert.match(picked.cart.items[0].name, /^Masala Dosa/);
  assert.equal((await get("orders")).length, 6);
});

test("regulars respect new limits, another city and a cleared memory", async (t) => {
  const { send, put, place } = await setup(t);
  await place("order 2 masala dosa");
  await place("order 2 masala dosa");
  await send("show me food under ₹60");
  const blocked = await send("my regular");
  assert.equal(blocked.kind, "refuse", blocked.text);
  assert.equal(blocked.cart.items.length, 0);
  await put("profile", { ...profile, city: "Hyderabad" });
  const away = await send("order my usual", "city");
  assert.match(away.text, /comes from Bengaluru.*in Hyderabad now/);
  await put("profile", profile);
  await send("forget my preferences", "city");
  const none = await send("order my usual", "city");
  assert.match(none.text, /don’t have a regular I can repeat/);
  assert.doesNotMatch(none.text, /first order/);
});

test("polite and spoken ways of asking for a regular all find it", async (t) => {
  const { send, get, place } = await setup(t);
  assert.match(
    (await send("I would like to order my usual.")).text,
    /don’t have a regular yet/,
  );
  await place("order 2 masala dosa");
  await place("order 2 masala dosa");
  for (const text of [
    "I would like to eat my usual regular.",
    "I would like to order my regular.",
    "Okay Genie, can I have my usual please?",
    "I'll have what I usually order",
    "same as always",
    "Do I have any regular orders?",
    "I'd like my usual from Sweet Corner 85 please",
  ]) {
    const r = await send(text);
    assert.equal(r.kind, "preview", text);
    assert.match(r.text, /^Here’s your regular/, text);
    await send("clear my cart");
  }
  // The greeting offers the usual, so a "yes" to it earns a preview.
  assert.match((await send("hi")).text, /Would you like your usual/);
  assert.equal((await send("yes")).kind, "preview");
  assert.equal((await get("orders")).length, 2);
  assert.equal((await send("Yes, place the place order.")).kind, "placed");
});
