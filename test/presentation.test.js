import { test } from "node:test";
import { dishTile } from "../public/presentation.js";
import { dishes } from "../src/catalog.js";
test("every menu variant maps to one of 46 distinct dish illustrations", () => {
  const families = new Map();
  for (const d of dishes) {
    const key = d.name.split(" (")[0];
    const tile = dishTile(d.name);
    assert.ok(tile >= 0 && tile < 48, d.name);
    assert.equal(tile, dishTile(key));
    families.set(key, tile);
  }
  assert.equal(families.size, 46);
  assert.equal(new Set(families.values()).size, 46);
});
import assert from "node:assert/strict";
import { once } from "node:events";
import { store } from "../src/store.js";
import { appFor } from "../src/app.js";
import { mount } from "../src/chat.js";
import { mealAt, mealRequest } from "../src/meals.js";
import { byDish, byRestaurant, compatible } from "../src/catalog.js";

const at = (time) => Date.parse("2026-12-24T" + time + ":00+05:30");
async function setup(t) {
  let now = at("08:30");
  const db = store(":memory:", () => now);
  const server = appFor(db, mount, null).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
    db.close();
  });
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  async function user(overrides = {}) {
    const profile = {
      diet: "veg",
      city: "Bengaluru",
      budget: 1000,
      allergens: ["peanut"],
      ...overrides,
    };
    const headers = { "Content-Type": "application/json" };
    const request = async (path, body) => {
      const res = await fetch(base + path, {
        method: body ? "POST" : "GET",
        headers,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok)
        throw Object.assign(Error((await res.json()).code), {
          status: res.status,
        });
      if (path !== "chat") return res.json();
      const events = (await res.text())
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const result = events.at(-1);
      assert.notEqual(result.kind, "error", result.text);
      return {
        ...result,
        calls: events.filter((e) => e.type === "tool").map((e) => e.name),
      };
    };
    const { token } = await request("eval/token", profile);
    headers.authorization = "Bearer " + token;
    const say = (text, conversation = "main") =>
      request("chat", { text, conversation });
    const pick = (r, number = 1, extra = {}) =>
      request("chat", {
        text: "Option " + number,
        pick: { setId: r.cards.setId, number },
        ...extra,
      });
    return { request, say, pick, profile };
  }
  return { user, time: (value) => (now = at(value)) };
}
test("IST meal boundaries including midnight are independent of the server's local time", () => {
  for (const [time, label] of Object.entries({
    "00:00": "Late-night",
    "04:59": "Late-night",
    "05:00": "Breakfast",
    "10:59": "Breakfast",
    "11:00": "Lunch",
    "15:59": "Lunch",
    "16:00": "Snack",
    "18:59": "Snack",
    "19:00": "Dinner",
    "22:59": "Dinner",
    "23:00": "Late-night",
  }))
    assert.equal(mealAt(at(time)).name, label, time);
  assert.equal(
    mealRequest("late night snacks", at("09:00")).meal.name,
    "Late-night",
  );
});
test("automatic meal suggestions follow Indian time in chat and Explore and stay read-only", async (t) => {
  const { user, time } = await setup(t);
  const { say, request } = await user();
  for (const h of ["08:00", "13:00", "17:00", "20:30", "23:30"]) {
    time(h);
    const meal = mealAt(at(h));
    const r = await say("what should I eat right now?", h);
    assert.equal(r.kind, "options", r.text);
    assert.ok(r.cards.lead.startsWith(meal.name));
    assert.ok(r.cards.items.every((d) => meal.dishes.test(d.name)));
    assert.ok(!r.calls.includes("add_to_cart"));
    const explore = await request("explore");
    assert.equal(explore.meal, meal.name);
    assert.ok(
      explore.picks.every((id) => meal.dishes.test(byDish.get(id).name)),
    );
    assert.equal((await request("cart")).total, 0);
  }
});
test("named meals override the clock and preserve sorting, refinements and explicit dishes", async (t) => {
  const { user } = await setup(t);
  const { say } = await user();
  const r = await say("show cheapest dinner options");
  const prices = r.cards.items.map((d) => d.price);
  assert.deepEqual(
    prices,
    prices.toSorted((a, b) => a - b),
  );
  assert.ok(
    r.cards.items.every((d) => mealAt(at("20:00")).dishes.test(d.name)),
  );
  const next = await say("under 500");
  assert.match(next.cards.lead, /Dinner/);
  assert.ok(next.cards.items.every((d) => d.price <= 500));
  const direct = await say("Order a masala dosa for my dinner", "direct");
  assert.equal(direct.kind, "preview");
  assert.match(direct.cart.items[0].name, /Masala Dosa/);
});
test("catalogue cards preserve diet, spice, allergens, price, ETA and ownership across cities", async (t) => {
  const { user } = await setup(t);
  let seen = 0;
  for (const city of [
    "Bengaluru",
    "Delhi",
    "Pune",
    "Hyderabad",
    "Mumbai",
    "Chennai",
  ]) {
    const { profile, say } = await user({
      city,
      diet: "jain",
      max_spice: 2,
      allergens: ["peanut", "dairy"],
      budget: 450,
    });
    const r = await say("suggest breakfast under 400 in 35 minutes");
    assert.equal(r.cart.total, 0);
    for (const [index, d] of (r.cards?.items ?? []).entries()) {
      const source = byDish.get(d.id);
      const venue = byRestaurant.get(source.restaurant_id);
      assert.ok(compatible(source, profile));
      assert.equal(d.name, r.options[index]);
      assert.equal(d.price, source.price);
      assert.equal(d.restaurant, venue.name);
      assert.equal(d.rating, source.rating);
      assert.equal(d.spice_level, source.spice_level);
      assert.deepEqual(d.allergens, source.allergens);
      assert.ok(
        d.price <= 400 &&
          d.eta_minutes <= 35 &&
          venue.is_open &&
          venue.city === city,
      );
      assert.ok(!("description" in d));
      seen++;
    }
  }
  assert.ok(seen > 0);
});
test("a click references a current numbered option, cannot inject a dish, grant consent, cross accounts or replay", async (t) => {
  const { user } = await setup(t);
  const { say, pick, request } = await user();
  const other = await user();
  const r = await say("recommend breakfast");
  const second = await say("suggest lunch");
  await assert.rejects(pick(r), /STALE/);
  await assert.rejects(other.pick(second), /STALE/);
  await assert.rejects(pick(second, 1, { text: "yes" }), /STALE/);
  await assert.rejects(
    pick(second, 1, {
      pick: { setId: second.cards.setId, number: 1, dish_id: "D2103" },
    }),
    /INPUT/,
  );
  assert.equal((await request("cart")).total, 0);
  const added = await pick(second, 2);
  assert.equal(added.kind, "preview");
  assert.equal(added.cart.items[0].id, second.cards.items[1].id);
  assert.deepEqual(await request("orders"), []);
  await assert.rejects(pick(second, 2), /STALE/);
  assert.equal((await request("cart")).total, second.cards.items[1].price);
});
test("a cart edit made after recommendations prevents an old card from writing", async (t) => {
  const { user } = await setup(t);
  const { say, pick, request } = await user();
  const r = await say("suggest lunch");
  await request("commerce/add_to_cart", { dish_id: "D2101" });
  const stale = await pick(r);
  assert.equal(stale.kind, "clarify");
  assert.ok(!stale.calls.includes("add_to_cart"));
  assert.equal(stale.cart.items.length, 1);
});
test("group breakfast cards filter the shared menu and reject an intervening guest edit", async (t) => {
  const { user } = await setup(t);
  const host = await user(),
    guest = await user({ diet: "jain", max_spice: 0 });
  const room = await host.request("groups/create", {
    label: "Host",
    restaurant_id: "R085",
  });
  await guest.request("groups/join", { invite: room.invite, label: "Guest" });
  await host.say("group order");
  await guest.say("group order");
  const r = await host.say("what should I eat right now?");
  assert.match(r.cards.lead, /Breakfast/);
  const g = await guest.say("show menu");
  assert.ok(g.cards.items.every((d) => d.spice_level === 0 && d.jain_friendly));
  const added = await guest.pick(g);
  assert.equal(added.kind, "cart");
  const changed = await host.pick(r);
  assert.equal(changed.kind, "clarify");
  assert.ok(!changed.calls.includes("add_to_cart"));
  assert.equal(
    (await host.request("groups/current")).group.cart.items.length,
    1,
  );
  assert.equal((await host.request("cart")).total, 0);
  assert.equal((await guest.say("checkout")).kind, "refuse");
});
test("time suggestions do not authorize purchase, relax a spoken allergy or override an impossible limit", async (t) => {
  const { user } = await setup(t);
  const { say, request } = await user({ allergens: [] });
  const r = await say("recommend breakfast without dairy or peanuts");
  assert.ok(
    r.cards.items.every(
      (d) => !d.allergens.includes("peanut") && !d.allergens.includes("dairy"),
    ),
  );
  assert.notEqual((await say("yes")).kind, "placed");
  const blocked = await say("suggest breakfast under 1 rupee");
  assert.ok(!blocked.cards);
  assert.equal((await request("cart")).total, 0);
  assert.deepEqual(await request("orders"), []);
});
