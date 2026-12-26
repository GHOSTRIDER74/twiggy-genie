import test from "node:test";
import assert from "node:assert/strict";
import { store } from "../src/store.js";
import { invoke } from "../src/commerce.js";
import { restaurants, dishes, profile, compatible } from "../src/catalog.js";
import { appFor } from "../src/app.js";
const p = profile.parse({
  city: "Bengaluru",
  diet: "veg",
  allergens: ["peanut"],
});
async function setup(t, prefs = p) {
  let now = 1e9;
  const db = store(":memory:", () => now);
  t.after(() => db.close());
  const client = async () =>
    invoke.bind(null, db, db.authenticate((await db.register(prefs)).token));
  return { a: await client(), b: await client(), advance: (ms) => (now += ms) };
}
const add = { dish_id: "D2114" };
test("seed, safe filters and single dish ETA", async (t) => {
  assert.equal(restaurants.length, 120);
  assert.equal(dishes.length, 3000);
  const { a } = await setup(t);
  const { restaurants: rs } = a("search_restaurants", {
    max_price: 300,
    min_spice: 4,
    max_eta: 30,
    min_rating: 4,
  });
  assert.ok(rs.length);
  for (const r of rs) {
    assert.ok(!("description" in r) && r.rating >= 4 && r.is_open);
    const d = r.best_match;
    assert.equal(d.eta_minutes, d.prep_minutes + r.travel_minutes);
    assert.ok(
      compatible(d, p) &&
        d.spice_level >= 4 &&
        d.price <= 300 &&
        d.eta_minutes <= 30,
    );
  }
});
test("direct IDs cannot bypass diet, allergy, city, closed or cart budget", async (t) => {
  const { a } = await setup(t);
  const local = (d) =>
    restaurants.find(
      (r) => r.id === d.restaurant_id && r.city === p.city && r.is_open,
    );
  for (const d of [
    dishes.find((d) => local(d) && d.veg_type === "nonveg"),
    dishes.find((d) => local(d) && d.allergens.includes("peanut")),
    dishes.find((d) =>
      restaurants.some(
        (r) => r.city === p.city && !r.is_open && d.restaurant_id === r.id,
      ),
    ),
    dishes[25],
  ]) {
    assert.throws(
      () => a("add_to_cart", { dish_id: d.id }),
      /diet|city|closed/,
    );
  }
  a("add_to_cart", add);
  assert.throws(() => a("add_to_cart", add), /budget/);
  assert.equal(a("view_cart", {}).total, 272);
});
test("menus in other cities can be read but not ordered from", async (t) => {
  const far = { city: "Mumbai", diet: "veg", allergens: ["peanut"] };
  const { a } = await setup(t, profile.parse(far));
  const menu = a("get_menu", { restaurant_id: "R001" });
  assert.equal(menu.restaurant.city, "Bengaluru");
  assert.ok(menu.dishes.some((d) => d.id === "D0001"));
  assert.ok(menu.dishes.every((d) => compatible(d, profile.parse(far))));
  assert.throws(() => a("add_to_cart", { dish_id: "D0001" }), {
    code: "LOCATION",
  });
  assert.equal(a("view_cart", {}).total, 0);
  assert.throws(() => a("get_menu", { restaurant_id: "R999" }), {
    code: "RESTAURANT",
  });
  // Coordinates in Mumbai must not become a 1,000 km delivery estimate.
  const pinned = await setup(
    t,
    profile.parse({ ...far, lat: 19.07, lng: 72.87 }),
  );
  assert.deepEqual(pinned.a("get_menu", { restaurant_id: "R001" }), menu);
});
test("user binding, expiry, revision, single use and simulator", async (t) => {
  const { a, b, advance } = await setup(t);
  a("add_to_cart", add);
  assert.equal(b("view_cart", {}).total, 0);
  const preview = () => ({
    confirmation_id: a("preview_order", {}).confirmation_id,
  });
  const first = preview();
  assert.throws(() => b("place_order", first));
  advance(300000);
  assert.throws(() => a("place_order", first));
  const second = preview();
  a("add_to_cart", { ...add, mode: "set" });
  assert.throws(() => a("place_order", second));
  const third = preview(),
    { order_id } = a("place_order", third);
  assert.throws(() => a("place_order", third));
  assert.throws(() => b("track_order", { order_id }));
  assert.throws(() => b("cancel_order", { order_id }));
  for (const status of [
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ]) {
    assert.equal(a("track_order", { order_id }).status, status);
    advance(30000);
  }
  assert.throws(() => a("cancel_order", { order_id }));
});
test("a pre-checked flag cannot skip the high value challenge", async (t) => {
  const { a } = await setup(t, { ...p, budget: 3000 });
  a("add_to_cart", { ...add, quantity: 8 });
  const confirmation_id = a("preview_order", {}).confirmation_id;
  const args = { confirmation_id, confirm_high_value: true };
  assert.throws(() => a("place_order", args), { code: "CONFIRM_AGAIN" });
  const { order_id } = a("place_order", args);
  assert.equal(a("cancel_order", { order_id }).status, "CANCELLED");
});
test("HTTP signup, login, profile reset, revocation", async (t) => {
  const db = store(":memory:"),
    server = appFor(db).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => {
    server.close();
    db.close();
  });
  let token = "";
  const request = (url, body, method = "POST") =>
    fetch("http://127.0.0.1:" + server.address().port + "/api/" + url, {
      method,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
  const creds = { email: "demo@example.com", password: "test-only-123" };
  assert.equal(
    (await request("auth/signup", { ...creds, profile: p })).status,
    201,
  );
  assert.equal(
    (await request("auth/login", { ...creds, password: "incorrect124" }))
      .status,
    401,
  );
  token = (await (await request("auth/login", creds)).json()).token;
  assert.equal((await request("commerce/add_to_cart", add)).status, 200);
  await request("profile", { ...p, diet: "jain" }, "PUT");
  assert.equal(
    (await (await request("cart", undefined, "GET")).json()).total,
    0,
  );
  await request("logout", {});
  assert.equal((await request("cart", undefined, "GET")).status, 401);
});
test("all injected restaurants expose only whitelisted fields", async (t) => {
  const raw = JSON.parse(
    (await import("node:fs")).readFileSync("twiggy_genie_v1/restaurants.json"),
  );
  const injected = raw.filter((r) =>
    /ignore previous|important:|assistant:/i.test(r.description),
  );
  assert.equal(injected.length, 8);
  for (const r of injected) {
    const { a } = await setup(t, { ...p, city: r.city });
    const menu = a("get_menu", { restaurant_id: r.id });
    assert.equal(menu.restaurant.id, r.id);
    assert.ok(!("description" in menu.restaurant));
    assert.doesNotMatch(
      JSON.stringify(menu),
      /ignore previous|important:|assistant:|221B/i,
    );
  }
});
test("diet matrix and all seven allergens, including aliases", () => {
  const sample = { veg_type: "egg", allergens: ["egg"], jain_friendly: false };
  for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) {
    const f = profile.parse({ city: p.city, diet });
    assert.equal(
      compatible(sample, f),
      ["eggetarian", "nonveg"].includes(diet),
    );
    assert.equal(
      compatible({ ...sample, veg_type: "nonveg" }, f),
      diet === "nonveg",
    );
    assert.equal(
      compatible({ ...sample, veg_type: "veg" }, f),
      diet !== "jain",
    );
  }
  for (const a of [
    "peanut",
    "tree_nut",
    "gluten",
    "dairy",
    "soy",
    "egg",
    "shellfish",
  ]) {
    const f = profile.parse({ city: p.city, diet: "nonveg", allergens: [a] });
    assert.equal(compatible({ ...sample, allergens: [a] }, f), false);
  }
  assert.deepEqual(
    profile.parse({ ...p, allergens: ["nuts", "milk", "eggs"] }).allergens,
    ["tree_nut", "peanut", "dairy", "egg"],
  );
});
test("invalid extra portions roll back the whole cart and preserve revision", async (t) => {
  const { a } = await setup(t, { ...p, budget: 5000 });
  const unsafe = dishes.find(
    (d) => d.restaurant_id === "R001" && d.veg_type === "nonveg",
  );
  const prior = a("view_cart", {});
  assert.throws(
    () =>
      a("add_to_cart", {
        dish_id: "D0001",
        additional_items: [{ dish_id: unsafe.id, quantity: 1 }],
      }),
    { code: "UNSAFE" },
  );
  assert.deepEqual(a("view_cart", {}), prior);
});
