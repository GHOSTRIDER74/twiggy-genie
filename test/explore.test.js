import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { harness } from "../scripts/harness.js";
import { profile } from "../src/catalog.js";
import { parse } from "../src/intent.js";
import { constrain } from "../src/food-intent.js";
import { store } from "../src/store.js";
import { invoke } from "../src/commerce.js";

const api = await harness();
after(api.close);
const p = { city: "Bengaluru", diet: "veg", budget: 1000, allergens: [] };
const target = (dish_id, action = "add", restaurant_id = "R001") => ({
  dish_id,
  action,
  restaurant_id,
});
const source = (name) =>
  JSON.parse(readFileSync("twiggy_genie_v1/" + name + ".json"));
test("all 120 venues and 3000 source rows round-trip through Explore and get_menu, including 430 zeroes", async (t) => {
  const db = store(":memory:");
  t.after(() => db.close());
  const raw = source("dishes"),
    venues = source("restaurants");
  const full = { ...p, diet: "nonveg", budget: 100000 };
  const { get } = await api.session(full);
  assert.equal((await fetch(api.base + "/api/explore")).status, 401);
  assert.equal((await get("explore?city=Nowhere")).code, "INPUT");
  const seen = new Set(),
    ids = new Set();
  let zero = 0,
    openZero = 0;
  for (const city of new Set(venues.map((r) => r.city))) {
    const uid = db.authenticate(
      (await db.register(profile.parse({ ...full, city }))).token,
    );
    const result = await get("explore?city=" + city);
    assert.equal(result.restaurants.length, 20);
    for (const r of result.restaurants) {
      assert.equal(r.city, city);
      assert.ok(!("description" in r));
      seen.add(r.id);
      assert.equal(r.dishes.length, 25);
      const args = { restaurant_id: r.id };
      const menu = invoke(db, uid, "get_menu", args);
      const noHeat = invoke(db, uid, "get_menu", {
        ...args,
        max_spice: 0,
        min_spice: 0,
      });
      assert.equal(menu.dishes.length, 25);
      for (const { reason, eta_minutes, ...d } of r.dishes) {
        ids.add(d.id);
        assert.deepEqual(
          d,
          raw.find((x) => x.id === d.id),
        );
        assert.equal(d.restaurant_id, r.id);
        assert.equal(eta_minutes, d.prep_minutes + r.travel_minutes);
        assert.deepEqual(
          menu.dishes.find((x) => x.id === d.id),
          { ...d, eta_minutes },
        );
        assert.equal(
          noHeat.dishes.some((x) => x.id === d.id),
          d.spice_level === 0,
        );
        assert.equal(Boolean(reason), city !== p.city || !r.is_open);
        if (!d.spice_level) {
          zero++;
          if (r.is_open) openZero++;
        }
      }
    }
  }
  assert.equal(seen.size, 120);
  assert.equal(ids.size, 3000);
  assert.equal(zero, 430);
  assert.equal(openZero, 401);
  assert.equal((await get("profile")).city, p.city);
  assert.equal((await get("cart")).total, 0);
});
test("max spice is a profile ceiling even for direct writes and mixed batches", async (t) => {
  const db = store(":memory:");
  t.after(() => db.close());
  const uid = db.authenticate(
    (await db.register(profile.parse({ ...p, max_spice: 0 }))).token,
  );
  const call = (name, args) => invoke(db, uid, name, args);
  for (const level of [-1, 6, 1.5]) {
    assert.throws(() => profile.parse({ ...p, max_spice: level }));
    assert.throws(() => call("search_restaurants", { min_spice: level }));
  }
  assert.deepEqual(
    call("search_restaurants", { min_spice: 1 }).restaurants,
    [],
  );
  for (const args of [
    { dish_id: "D0001" },
    { dish_id: "D0013", additional_items: [{ dish_id: "D0001", quantity: 1 }] },
  ]) {
    assert.throws(() => call("add_to_cart", args), { code: "UNSAFE" });
    assert.equal(call("view_cart", {}).total, 0);
  }
  assert.equal(
    call("add_to_cart", { dish_id: "D0013" }).items[0].spice_level,
    0,
  );
});
test("English and Hinglish heat requests keep zero through model extraction", async () => {
  for (const text of [
    "not spicy",
    "no spice",
    "without chilli",
    "bina mirch",
    "no heat",
    "spice level 0",
    "0/5 spice",
    "spice tolerance is 0",
  ]) {
    const { filters, unknownAllergy } = parse(text);
    assert.equal(unknownAllergy, false, text);
    constrain(filters, { spice: "spicy", avoid: [] }, text);
    assert.equal(filters.max_spice, 0, text);
    assert.equal(filters.min_spice ?? 0, 0);
  }
  const { send } = await api.session(p);
  for (const level of [0, 1, 2, 3, 4, 5]) {
    const r = await send(
      "Show me food at spice level " + level + "/5",
      "heat" + level,
    );
    assert.equal(r.kind, "options", r.text);
    assert.equal(
      (await send("option 1", "heat" + level)).cart.items[0].spice_level,
      level,
    );
    await send("clear cart", "heat" + level);
  }
  assert.equal((await send("order spice 6")).kind, "clarify");
});
test("Ask Genie preserves the exact listing among duplicate names and requires explicit approval", async () => {
  const { send, get } = await api.session(p);
  const r = await send("Tell me about it", "main", target("D0013", "ask"));
  assert.equal(r.kind, "details");
  assert.deepEqual(r.calls, ["view_cart", "get_menu"]);
  assert.match(r.text, /spice 0\/5/);
  assert.equal(r.cart.total, 0);
  assert.match((await send("is it spicy?")).text, /spice 0\/5/);
  const chosen = await send("add it");
  assert.equal(chosen.cart.items[0].id, "D0013");
  assert.equal(chosen.kind, "preview");
  assert.equal((await get("orders")).length, 0);
  const ask = await send("yes", "main", target(undefined, "ask"));
  assert.equal(ask.kind, "details");
  assert.equal((await send("yes")).kind, "clarify");
  assert.equal((await get("orders")).length, 0);
  assert.equal((await send("review my cart")).kind, "preview");
  assert.equal((await send("yes")).order.items[0].id, "D0013");
});
test("forged IDs, remote, closed, diet, allergen and chat conflicts cannot edit the cart", async () => {
  const { send, get } = await api.session({ ...p, allergens: ["peanut"] });
  await send("show me food with no heat");
  const rows = (await get("explore")).restaurants.flatMap((r) => r.dishes);
  for (const id of ["D0001", "D0002", "D0010", "D0301"])
    assert.ok(rows.find((d) => d.id === id).reason);
  for (const action of [
    target("D0001"),
    target("D0002"),
    target("D0010"),
    target("D0301", "add", "R013"),
    target("D0026", "add", "R002"),
    target("D0001", "add", "R002"),
    target("D9999"),
  ]) {
    const r = await send("Add this", "main", action);
    assert.ok(["refuse", "error"].includes(r.kind), r.text);
    assert.ok(!r.calls.includes("add_to_cart"));
    assert.equal((await get("cart")).total, 0);
  }
  assert.equal((await send("yes")).kind, "clarify");
  assert.equal((await get("orders")).length, 0);
});
test("Explore picks use saved tastes but respect eligibility and remaining cart budget", async () => {
  const { send, get } = await api.session({ ...p, budget: 500 });
  await send("Remember I like South Indian food");
  let data = await get("explore");
  assert.ok(data.personalized);
  assert.equal(data.picks.length, 3);
  for (const id of data.picks)
    assert.equal(
      data.restaurants.find((r) => r.dishes.some((d) => d.id === id)).cuisine,
      "South Indian",
    );
  const result = await send("Add this", "main", target("D0013"));
  assert.equal(result.kind, "preview");
  data = await get("explore");
  for (const r of data.restaurants)
    for (const d of r.dishes)
      if (!d.reason) {
        // Another restaurant starts a separate order with its own budget.
        assert.equal(r.separate, r.id !== "R001");
        assert.ok(d.price + (r.separate ? 0 : result.cart.total) <= 500);
      }
  const denied = await send("Add another", "main", target("D0001"));
  assert.equal(denied.kind, "refuse");
  assert.equal(denied.cart.revision, result.cart.revision);
  assert.equal((await send("yes")).kind, "clarify");
});
test("one step milder from level 1 reaches zero and stops there", async () => {
  const { send } = await api.session(p);
  await send("Add this", "main", target("D0022"));
  const swap = await send("something less spicy");
  assert.equal(swap.kind, "preview", swap.text);
  assert.equal(swap.cart.items[0].spice_level, 0);
  const last = await send("something less spicy");
  assert.equal(last.kind, "refuse");
  assert.match(last.text, /mildest/);
});
test("impossible requests give specific reasons and leave both cart and approval empty", async () => {
  const { send, get } = await api.session(p);
  for (const [text, why] of [
    ["Order sushi", /No menu lists sushi in Bengaluru/],
    ["Order chicken", /diet and allergen/],
    ["Order a dosa in 1 minute", /fastest.*1 min/],
    ["Order 10 dosas under ₹100", /₹10 per portion/],
    ["Order a dosa with spice 0", /spice limit/],
    [
      "order from " + source("restaurants").find((r) => r.id === "R013").name,
      /closed/,
    ],
  ]) {
    const r = await send(text, text);
    assert.equal(r.kind, "refuse", r.text);
    assert.match(r.text, why);
    assert.equal(r.cart.total, 0);
    assert.equal((await send("yes", text)).kind, "clarify");
  }
  assert.equal((await get("orders")).length, 0);
});
test("unavailable dessert recovery is opt-in, keeps price and allergy constraints, and still needs approval", async () => {
  const { get, send } = await api.session({
    ...p,
    city: "Mumbai",
    allergens: ["tree_nut"],
  });
  const r = await send("a dessert under 150");
  assert.equal(r.kind, "refuse");
  assert.match(r.text, /No menu lists desserts in Mumbai/);
  assert.ok(r.browse);
  const next = await send(r.browse);
  assert.equal(next.kind, "options", next.text);
  assert.equal(next.cart.total, 0);
  const choice = await send("option 1");
  assert.equal(choice.kind, "preview");
  assert.ok(
    choice.cart.total <= 150 &&
      !choice.cart.items[0].allergens.includes("tree_nut"),
  );
  assert.equal((await get("orders")).length, 0);
});
test("profile spice maximum survives saved tastes and chat refinements", async () => {
  const { send, get } = await api.session({ ...p, max_spice: 0 });
  await send("remember I prefer spicy food");
  assert.equal((await send("my spice tolerance is 0")).kind, "details");
  assert.match((await send("What's my spice tolerance?")).text, /0\/5/);
  const impossible = await send("order spicy food");
  assert.equal(impossible.kind, "refuse");
  assert.match(impossible.text, /spice limit of 0/);
  assert.equal((await send("something nice")).kind, "clarify");
  const options = await send("show me dishes with no spice");
  assert.equal(options.kind, "options");
  const current = await get("explore");
  const all = current.restaurants.flatMap((r) => r.dishes);
  for (const id of current.picks)
    assert.equal(all.find((d) => d.id === id).spice_level, 0);
  assert.equal((await send("option 1")).cart.items[0].spice_level, 0);
});
