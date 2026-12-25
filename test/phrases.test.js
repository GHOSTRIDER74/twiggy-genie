import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { harness } from "../scripts/harness.js";
import { parse } from "../src/intent.js";
import { plainly } from "../src/phrases.js";

const raw = JSON.parse(readFileSync("twiggy_genie_v1/dishes.json"));
const venues = JSON.parse(readFileSync("twiggy_genie_v1/restaurants.json"));
const api = await harness();
after(() => api.close());
const profile = { diet: "veg", allergens: [], city: "Bengaluru", budget: null };
const read = (text) => parse(plainly(text));

test("a spending limit survives every way of saying it", () => {
  for (const text of [
    "dosa under 300",
    "dosa 300 max",
    "dosa max 300",
    "dosa for 300 or less",
    "dosa for 300",
    "dosa, not above 300",
    "dosa not over 300",
    "dosa 300 budget",
    "dosa maximum of 300",
    "dosa under three hundred",
    "dosa between 200 and 300",
    "dosa 200-300 rupees",
    "dosa 300 tak",
    "dosa 300 rupaye tak",
    "dosa 300 rupaye mein",
    "dosa 300 ke andar",
    "dosa 300 se kam",
    "dosa 300 se zyada nahi",
    "dosa teen sau tak",
  ]) {
    const { filters, quantity, query } = read(text);
    assert.equal(filters.max_price, 300, text);
    assert.equal(quantity, 1, text);
    assert.equal(query, "dosa", text);
  }
  assert.equal(read("thali under 1.5k").filters.max_price, 1500);
  assert.equal(read("dosa in 30 minutes").filters.max_price, undefined);
  assert.equal(read("dosa within half an hour").filters.max_eta, 30);
  assert.equal(read("4 star dosa").rating, 4);
  assert.equal(read("4 star dosa").quantity, 1);
});
test("restaurant numbers are never read as prices", () => {
  for (const r of venues) {
    const text = "dosa from " + r.name.toLowerCase() + " under 250";
    const got = read(text);
    assert.equal(got.filters.max_price, 250, text);
    assert.equal(got.restaurant, r.name);
    assert.equal(
      read("order from " + r.name + " mein").filters.max_price,
      undefined,
    );
  }
});
test("allergies are kept in English, Hinglish and Hindi", () => {
  for (const [text, allergen] of [
    ["I'm lactose intolerant, get me noodles", "dairy"],
    ["no cheese please, veg thali", "dairy"],
    ["thali without butter", "dairy"],
    ["I have celiac disease, dinner please", "gluten"],
    ["mujhe mungfali se allergy hai, dosa", "peanut"],
    ["doodh mat dalna, dosa", "dairy"],
    ["bina kaju ka paneer", "tree_nut"],
    ["मूंगफली से एलर्जी है, डोसा", "peanut"],
  ])
    assert.ok(read(text).filters.exclude_allergens.includes(allergen), text);
  // These name dishes, so the food itself must not become an exclusion.
  for (const text of ["butter chicken", "paneer butter masala"])
    assert.deepEqual(read(text).filters.exclude_allergens, [], text);
  // Mustard can't be checked. It must not be "corrected" to custard.
  assert.match(plainly("allergic to mustard"), /mustard/);
});
test("no longer sentence becomes a yes", () => {
  for (const text of [
    "haan lekin thoda ruko",
    "haan but no peanuts",
    "theek hai",
    "order kar do",
    "ok",
    "achha",
    "haan nahi",
    "kar do dosa",
  ])
    assert.doesNotMatch(plainly(text), /^(?:yes|confirm)\b/, text);
  for (const text of ["haan", "haan ji", "haan bhai kar do", "हाँ"])
    assert.equal(plainly(text), "yes", text);
});
test("common misspellings find the dish, and real words are left alone", () => {
  for (const [text, dish] of [
    ["chiken biriyani", "chicken biryani"],
    ["panner buttar masala", "paneer butter masala"],
    ["masala doza", "masala dosa"],
    ["choclate brownie", "chocolate brownie"],
  ])
    assert.equal(plainly(text), dish);
  const text = "please send something better from hyderabad";
  assert.equal(plainly(text), text);
});
test("Hinglish works from the first request to cancelling", async () => {
  const { send } = await api.session(profile);
  let r = await send("do masala dosa mangwa do 600 tak");
  assert.equal(r.kind, "preview", r.text);
  assert.equal(r.cart.items[0].quantity, 2);
  r = await send("ek kam karo");
  assert.equal(r.cart.items[0].quantity, 1);
  r = await send("ek aur");
  assert.equal(r.cart.items[0].quantity, 2);
  // The limit from the first message still applies.
  r = await send("ek aur");
  assert.equal(r.kind, "refuse");
  assert.equal((await send("mera cart dikhao")).kind, "preview");
  r = await send("theek hai");
  assert.equal(r.kind, "preview");
  assert.ok(!r.calls.includes("place_order"));
  assert.equal((await send("haan ji")).kind, "placed");
  assert.equal((await send("mera order kahan hai?")).kind, "tracking");
  assert.equal((await send("order cancel karo")).kind, "cancelled");
});
test("a polite ok never places an order over ₹2,000 either", async () => {
  const { send, get } = await api.session(profile);
  await send("order 9 masala dosa");
  assert.equal((await send("yes")).kind, "challenge");
  assert.equal((await send("ok")).kind, "challenge");
  assert.equal((await get("orders")).length, 0);
  assert.equal((await send("yes")).kind, "placed");
});
test("my usual repeats the basket ordered most, after a fresh yes", async () => {
  const { send, get } = await api.session(profile);
  assert.equal((await send("my usual")).kind, "clarify");
  for (const text of ["2 masala dosa and 1 medu vada", "gulab jamun"]) {
    await send("order " + text);
    await send("yes");
  }
  await send("order 2 masala dosa and 1 medu vada");
  await send("yes");
  await send("order gulab jamun");
  await send("cancel");
  await send("clear cart");
  const hello = await send("hi");
  assert.match(hello.text, /usual Masala Dosa and Medu Vada/);
  assert.deepEqual(hello.prompts[0], "My usual");
  const r = await send("get me my usual please");
  assert.equal(r.kind, "preview", r.text);
  assert.deepEqual(
    r.cart.items.map((d) => d.quantity),
    [2, 1],
  );
  assert.equal((await get("orders")).length, 3);
});
test("restaurants are listed as places and open their own menu", async () => {
  const { send } = await api.session({ ...profile, allergens: ["peanut"] });
  const r = await send("top rated restaurants near me");
  assert.equal(r.kind, "details");
  assert.equal(r.cart.items.length, 0);
  const names = venues.filter((v) => r.text.includes(v.name));
  assert.ok(names.length >= 5);
  assert.ok(names.every((v) => v.city === "Bengaluru" && v.is_open));
  const menu = await send("the second one");
  assert.equal(menu.kind, "options", menu.text);
  assert.equal(new Set(menu.cards.items.map((d) => d.restaurant)).size, 1);
  assert.ok(r.text.includes("2. " + menu.cards.items[0].restaurant));
});
test("asking for more shows different dishes within the same limits", async () => {
  const { send } = await api.session(profile);
  const first = await send("show me food under ₹300");
  const next = await send("show me more");
  assert.equal(next.kind, "options", next.text);
  const names = (r) => r.cards.items.map((d) => d.name.split(" (")[0]);
  assert.equal(
    new Set(names(first)).isDisjointFrom(new Set(names(next))),
    true,
  );
  assert.ok(next.cards.items.every((d) => d.price <= 300));
});
test("two dishes can be compared without touching the cart", async () => {
  const { send } = await api.session(profile);
  const r = await send(
    "what's the difference between masala dosa and medu vada?",
  );
  assert.equal(r.kind, "options", r.text);
  assert.equal(r.cards.items.length, 2);
  assert.equal(r.cart.items.length, 0);
  assert.equal(
    (await send("2")).cart.items[0].name.split(" (")[0],
    "Medu Vada",
  );
  const none = await send("masala dosa vs rava dosa");
  assert.match(none.text, /No menu here lists rava dosa/);
});
test("Genie says when the dish asked for isn't sold", async () => {
  const { send } = await api.session(profile);
  const r = await send("order paneer tikka");
  assert.match(r.text, /^No menu here lists paneer tikka/);
  assert.doesNotMatch((await send("order kadai paneer", "b")).text, /No menu/);
});
test("the cheapest and fastest dish is found across the city", async () => {
  for (const [word, key] of [
    ["cheapest", (d) => d.price],
    ["fastest", (d) => d.eta_minutes],
  ]) {
    const { send } = await api.session({ ...profile, city: "Pune" });
    const pick = (await send("order the " + word + " vada pav")).cart.items[0];
    const all = await send("show vada pav", "all");
    assert.ok(
      all.cards.items.every((d) => key(pick) <= key(d)),
      word,
    );
    if (word === "cheapest") {
      const open = new Set(
        venues.filter((v) => v.city === "Pune" && v.is_open).map((v) => v.id),
      );
      const prices = raw
        .filter((d) => open.has(d.restaurant_id) && /^Vada Pav/.test(d.name))
        .map((d) => d.price);
      assert.equal(pick.price, Math.min(...prices));
    }
  }
});
test("a milder swap doesn't turn dinner into dessert", async () => {
  const { send } = await api.session(profile);
  await send("something spicy under ₹300 that arrives in 30 minutes");
  const r = await send("swap it for something less spicy");
  assert.equal(r.kind, "preview", r.text);
  assert.notEqual(r.cart.restaurant.cuisine, "Desserts");
  assert.ok(r.cart.items[0].spice_level < 4);
});
test("test tokens accept common spellings of a city and diet", async () => {
  const { get } = await api.session({
    diet: "Vegetarian",
    allergens: ["peanuts"],
    city: "bangalore",
    budget: 500,
  });
  const p = await get("profile");
  assert.deepEqual([p.city, p.diet, p.budget], ["Bengaluru", "veg", 500]);
  await assert.rejects(api.session({ diet: "veg", city: "Paris" }));
});
test("random wording never breaks a limit, allergy or diet", async () => {
  // A fixed seed keeps any failure repeatable.
  let seed = 26;
  const pick = (list) =>
    list[(seed = (seed * 1103515245 + 12345) % 2147483648) % list.length];
  const byId = new Map(raw.map((d) => [d.id, d]));
  let user;
  for (let i = 0; i < 120; i++) {
    // Each diner sends a few requests, in a new chat with an empty cart.
    if (i % 6 === 0) {
      const diet = pick(["veg", "nonveg", "eggetarian", "jain"]);
      const city = pick(["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune"]);
      user = { diet, ...(await api.session({ ...profile, diet, city })) };
    }
    const { diet } = user;
    const chat = "c" + i;
    await user.send("clear cart", chat);
    const cap = pick([150, 250, 400, 600]);
    const [avoid, tag] = pick([
      ["mungfali mat dalna", "peanut"],
      ["I'm lactose intolerant", "dairy"],
      ["gluten se allergy hai", "gluten"],
      ["no eggs", "egg"],
    ]);
    const limit = pick([
      " tak",
      " max",
      " or less",
      " rupaye mein",
      " ke andar",
    ]);
    const text =
      pick(["order ", "mujhe chahiye ", "get me ", ""]) +
      pick(["do dosa", "something spicy", "biryani", "kuch halka khana"]) +
      " " +
      cap +
      limit +
      ", " +
      avoid;
    const r = await user.send(text, chat);
    const shown = r.cards?.items ?? [];
    for (const d of [...r.cart.items, ...shown]) {
      const source = byId.get(d.id);
      assert.ok(!source.allergens.includes(tag), text);
      if (diet !== "nonveg") assert.notEqual(source.veg_type, "nonveg", text);
      if (diet === "jain") assert.ok(source.jain_friendly, text);
      assert.ok(d.price * (d.quantity ?? r.cards.quantity) <= cap, text);
    }
    assert.ok(r.cart.total <= cap, text);
    assert.ok(!r.calls.includes("place_order"), text);
  }
});

test("a conditional yes keeps its new restriction and orders nothing", async () => {
  const byId = new Map(raw.map((d) => [d.id, d]));
  for (const text of [
    "yes but no dairy",
    "yes, but I'm lactose intolerant",
    "haan lekin doodh mat dalna",
  ]) {
    const { send, get } = await api.session(profile);
    await send("order kadai paneer");
    let r = await send(text);
    assert.equal(r.kind, "clarify", r.text);
    assert.match(r.text, /Nothing is ordered yet.*no dairy/);
    assert.equal((await send("yes")).kind, "clarify");
    // The cart that breaks the new rule can't be reviewed or ordered.
    assert.equal((await send("review my cart")).kind, "refuse");
    r = await send("swap it for something else");
    assert.equal(r.kind, "preview", r.text);
    assert.ok(!byId.get(r.cart.items[0].id).allergens.includes("dairy"));
    // The allergy outlives both a cleared cart and a placed order.
    assert.match((await send("clear cart")).text, /still leaving out dairy/);
    for (let i = 0; i < 2; i++) {
      r = await send("show me north indian");
      for (const d of r.cards.items)
        assert.ok(!byId.get(d.id).allergens.includes("dairy"), d.name);
      await send("1");
      assert.equal((await send("yes")).kind, "placed");
    }
    assert.equal((await get("orders")).length, 2);
  }
});
test("a conditional yes keeps a new limit, and other refusals keep allergies", async () => {
  const { send } = await api.session(profile);
  await send("order kadai paneer");
  const r = await send("yes, if it is under ₹150");
  assert.match(r.text, /₹150 at most/);
  assert.equal((await send("review my cart")).kind, "refuse");
  await send("order from Mumbai with no dairy", "far");
  const next = await send("order kadai paneer", "far");
  assert.equal(next.kind, "refuse", next.text);
  await send("order kadai paneer", "onion");
  assert.match((await send("yes but no onion", "onion")).text, /can’t verify/);
});
