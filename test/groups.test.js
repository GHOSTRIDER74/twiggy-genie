import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { store } from "../src/store.js";
import { appFor } from "../src/app.js";
import { mount } from "../src/chat.js";
import { connect } from "../src/client.js";

const base = { diet: "veg", allergens: [], city: "Bengaluru", budget: 3500 };
async function fixture(t, hostProfile = {}, venue = "R085") {
  let now = Date.now();
  const db = store(":memory:", () => now);
  const server = appFor(db, mount).listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const clients = [];
  t.after(async () => {
    await Promise.allSettled(clients.map((c) => c.close()));
    server.close();
    server.closeAllConnections();
    db.close();
  });
  async function user(profile = {}) {
    const headers = { "Content-Type": "application/json" };
    async function request(path, args, method = args ? "POST" : "GET") {
      const r = await fetch(url + "/api/" + path, {
        method,
        headers,
        body: JSON.stringify(args),
      });
      const data = await r.json();
      if (!r.ok) throw Object.assign(Error(data.message), { code: data.code });
      return data;
    }
    const { token } = await request("eval/token", { ...base, ...profile });
    headers.authorization = "Bearer " + token;
    const client = await connect(url + "/mcp", token);
    clients.push(client);
    const tool = async (name, args = {}) => {
      const result = await client.callTool({ name, arguments: args });
      if (result.isError) {
        const failure = JSON.parse(result.content[0].text);
        throw Object.assign(Error(failure.message), { code: failure.code });
      }
      return result.structuredContent;
    };
    const group = async () => (await request("groups/current")).group;
    const manage = (action, args) => request("groups/" + action, args);
    return { group, manage, request, tool, headers, base: url };
  }
  const host = await user({ ...hostProfile, address: "Private host home" });
  const { invite, group_id } = await host.manage("create", {
    restaurant_id: venue,
    label: "Sam",
  });
  const guest = async (profile = {}, label = "Jo", link = invite) => {
    const visitor = await user(profile);
    await visitor.manage("join", { invite: link, label });
    return visitor;
  };
  const params = async () => ({
    group_id,
    expected_revision: (await host.group()).revision,
  });
  const edit = async (who, dish_id, quantity = 1, other = {}) =>
    who.tool("add_to_cart", {
      ...(await params()),
      dish_id,
      quantity,
      ...other,
    });
  const preview = async () => host.tool("preview_order", await params());
  const place = (confirmation_id, extra = {}) =>
    host.tool("place_order", { group_id, confirmation_id, ...extra });
  return {
    host,
    user,
    guest,
    edit,
    preview,
    place,
    params,
    group_id,
    invite,
    db,
    url,
    advance: (n) => (now += n),
  };
}
const denied = (promise, code) => assert.rejects(promise, { code });
test("invitations disclose only basic venue details and need explicit authenticated membership", async (t) => {
  const { host, user, invite, group_id, db, url } = await fixture(t);
  assert.equal((await fetch(url + "/api/groups/current")).status, 401);
  const outsider = await user();
  const info = await outsider.manage("invite", { invite });
  assert.deepEqual(Object.keys(info).sort(), ["expires", "restaurant"]);
  assert.ok(!JSON.stringify(info).includes("Private"));
  assert.equal(await outsider.group(), null);
  assert.notEqual(
    db.get("SELECT invite_hash FROM group_rooms").invite_hash,
    invite,
  );
  await denied(outsider.tool("view_cart", { group_id }), "GROUP");
  await denied(
    outsider.manage("join", { invite, label: "Jo", host: true }),
    "INPUT",
  );
  await denied(outsider.manage("join", { invite, label: "<script>" }), "INPUT");
  await denied(outsider.manage("join", { invite, label: "Sam" }), "NAME");
  await denied(
    outsider.manage("join", { invite: group_id, label: "Jo" }),
    "INVITE",
  );
  await denied(host.manage("join", { invite, label: "Sam2" }), "GROUP_ACTIVE");
  assert.equal((await host.group()).members.length, 1);
});
test("host restrictions and each diner's own diet, spice, allergens and budget constrain direct IDs", async (t) => {
  const { host, guest, edit, group_id } = await fixture(t);
  const jo = await guest({
    diet: "jain",
    max_spice: 0,
    allergens: ["peanut"],
    budget: 450,
  });
  const cam = await guest({ diet: "nonveg" }, "Cam");
  const menu = await jo.tool("get_menu", { group_id, restaurant_id: "R085" });
  assert.deepEqual(
    menu.dishes.map((d) => d.id),
    (await jo.group()).menu.map((d) => d.id),
  );
  await denied(
    jo.tool("get_menu", { group_id, restaurant_id: "R001" }),
    "GROUP",
  );
  for (const [u, id] of [
    [jo, "D2101"],
    [jo, "D2104"],
    [cam, "D2121"],
    [host, "D2103"],
    [cam, "D2103"],
  ])
    await denied(edit(u, id), "UNSAFE");
  await denied(edit(jo, "D2102", 2), "BUDGET");
  await denied(edit(jo, "D0151"), "MIXED");
  await denied(
    edit(host, "D2101", 1, {
      additional_items: [{ dish_id: "D2103", quantity: 1 }],
    }),
    "UNSAFE",
  );
  assert.equal((await host.group()).cart.total, 0);
  assert.ok(
    (await jo.group()).menu.every(
      (d) =>
        d.jain_friendly &&
        d.spice_level === 0 &&
        !d.allergens.includes("peanut"),
    ),
  );
  await edit(jo, "D2102");
  await edit(host, "D2101");
  assert.equal((await host.group()).cart.total, 681);
});
test("a later allergy cannot join an incompatible table and group budget is atomic", async (t) => {
  const { host, guest, edit } = await fixture(t, { budget: 500 });
  await edit(host, "D2103");
  await denied(guest({ allergens: ["peanut"] }), "UNSAFE");
  assert.equal((await host.group()).members.length, 1);
  const jo = await guest();
  const before = await host.group();
  await denied(edit(jo, "D2101"), "BUDGET");
  assert.deepEqual(await host.group(), before);
  await denied(
    jo.request("profile", { ...base, diet: "jain" }, "PUT"),
    "GROUP_ACTIVE",
  );
  await denied(
    host.request("profile", { ...base, budget: 20 }, "PUT"),
    "GROUP_ACTIVE",
  );
});
test("same dish stays attributed separately and clear, set and swaps only affect the caller", async (t) => {
  const { host, guest, edit, params } = await fixture(t);
  const jo = await guest();
  await edit(host, "D2101", 2);
  await edit(jo, "D2101");
  await edit(jo, "D2101", 3, { mode: "set" });
  assert.deepEqual(
    (await host.group()).cart.items.map((d) => [d.diner, d.quantity]),
    [
      ["Sam", 2],
      ["Jo", 3],
    ],
  );
  await jo.tool("add_to_cart", { ...(await params()), mode: "clear" });
  await denied(edit(jo, "D2102", 1, { replace_dish_id: "D2101" }), "MISSING");
  assert.equal((await host.group()).cart.total, 544);
});
test("concurrent stale edits cannot overwrite a previous contribution", async (t) => {
  const { host, guest, params } = await fixture(t);
  const jo = await guest();
  const args = { ...(await params()), dish_id: "D2101" };
  const writes = await Promise.allSettled(
    [host, jo].map((u) => u.tool("add_to_cart", args)),
  );
  assert.equal(writes.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(writes.find((x) => x.reason).reason.code, "STALE");
  assert.equal((await host.group()).cart.total, 272);
});
test("guest cannot view the address, rotate, remove, approve, track or cancel even with IDs", async (t) => {
  const { host, guest, edit, params, preview, place, group_id, invite, db } =
    await fixture(t);
  const jo = await guest();
  await edit(jo, "D2102");
  const a = await params();
  const { confirmation_id } = await preview();
  await denied(jo.manage("rotate", a), "HOST");
  await denied(jo.manage("remove", { ...a, seat: 2 }), "HOST");
  await denied(jo.tool("preview_order", a), "HOST");
  await denied(
    jo.tool("place_order", {
      group_id,
      confirmation_id,
      confirm_high_value: true,
    }),
    "HOST",
  );
  const snapshot = JSON.stringify(await jo.group());
  for (const secret of [
    invite,
    confirmation_id,
    "Private host home",
    "address",
    "invite_hash",
    '"uid":',
  ])
    assert.ok(!snapshot.includes(secret));
  const order = await place(confirmation_id);
  assert.equal(order.address, "Private host home");
  assert.deepEqual(
    db.recentOrders(db.get("SELECT host FROM group_rooms").host),
    [],
  );
  assert.equal(order.group_id, group_id);
  assert.equal(order.items[0].diner, "Jo");
  const shared = await jo.group();
  assert.equal(shared.status, "PLACED");
  assert.ok(!JSON.stringify(shared).includes(order.order_id));
  assert.ok(!JSON.stringify(shared).includes(order.address));
  // A member follows the order without its real ID, the address or the host.
  const [followed, ...others] = await jo.request("orders");
  assert.deepEqual(others, []);
  assert.equal(followed.status, "PLACED");
  assert.equal(followed.total, order.total);
  assert.equal(followed.joined, true);
  for (const secret of [order.order_id, order.address, "address", '"uid":'])
    assert.ok(!JSON.stringify(followed).includes(secret), secret);
  assert.deepEqual(
    db.recentOrders(db.authenticate(jo.headers.authorization.slice(7))),
    [],
  );
  for (const tool of ["track_order", "cancel_order"])
    await denied(jo.tool(tool, { order_id: order.order_id }), "ORDER");
  await host.tool("cancel_order", { order_id: order.order_id });
  assert.equal((await jo.group()).status, "CANCELLED");
  assert.equal((await jo.request("orders"))[0].status, "CANCELLED");
  await denied(edit(jo, "D2101"), "FINISHED");
  await denied(jo.manage("invite", { invite }), "INVITE");
});
test("personal and group approvals cannot be exchanged even when revisions and totals match", async (t) => {
  const { host, edit, preview, place } = await fixture(t);
  const personal = await host.tool("add_to_cart", { dish_id: "D2101" });
  const shared = await edit(host, "D2101");
  assert.equal(personal.revision, shared.revision);
  const original = await host.tool("preview_order");
  await denied(place(original.confirmation_id), "PREVIEW");
  const group = await preview();
  await denied(
    host.tool("place_order", { confirmation_id: group.confirmation_id }),
    "PREVIEW",
  );
  await place(group.confirmation_id);
  assert.deepEqual(await host.tool("view_cart"), personal);
});
test("guest edits, joins, leaving and expiry revoke the host's old approval", async (t) => {
  const { host, guest, edit, preview, place, advance, params } =
    await fixture(t);
  await edit(host, "D2101");
  const first = await preview();
  const jo = await guest();
  await denied(place(first.confirmation_id), "PREVIEW");
  const second = await preview();
  await edit(jo, "D2102");
  await denied(place(second.confirmation_id), "PREVIEW");
  const third = await preview();
  await jo.manage("leave", await params());
  assert.equal((await host.group()).cart.total, 272);
  await denied(place(third.confirmation_id), "PREVIEW");
  const last = await preview();
  advance(300000);
  await denied(place(last.confirmation_id), "PREVIEW");
  assert.deepEqual(await host.request("orders"), []);
});
test("a second approval is still required above ₹2,000 and only one simultaneous placement wins", async (t) => {
  const { host, guest, edit, preview, place } = await fixture(t);
  const jo = await guest();
  await edit(host, "D2101", 6);
  await edit(jo, "D2102");
  const first = await preview();
  assert.equal(first.requires_extra_confirmation, true);
  const yes = { confirm_high_value: true };
  await denied(place(first.confirmation_id, yes), "CONFIRM_AGAIN");
  await edit(jo, "D2102");
  await denied(place(first.confirmation_id, yes), "PREVIEW");
  const second = await preview();
  await denied(place(second.confirmation_id), "CONFIRM_AGAIN");
  await denied(place(second.confirmation_id), "CONFIRM_AGAIN");
  const checks = await Promise.allSettled([
    place(second.confirmation_id, yes),
    place(second.confirmation_id, yes),
  ]);
  assert.equal(checks.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal((await host.request("orders")).length, 1);
});
test("rotation and expulsion invalidate links and access, host closing ends the group", async (t) => {
  const { host, guest, user, params, group_id, invite, edit } =
    await fixture(t);
  const jo = await guest();
  await edit(jo, "D2102");
  const rotated = await host.manage("rotate", await params());
  const outsider = await user();
  await denied(outsider.manage("join", { invite, label: "Sam2" }), "INVITE");
  const removed = await host.manage("remove", {
    ...(await params()),
    seat: (await jo.group()).seat,
  });
  await denied(jo.tool("view_cart", { group_id }), "GROUP");
  await denied(
    jo.manage("join", { invite: rotated.invite, label: "Jo" }),
    "INVITE",
  );
  assert.equal((await host.group()).cart.total, 0);
  await outsider.manage("join", { invite: removed.invite, label: "Kai" });
  await host.manage("leave", await params());
  assert.equal(await outsider.group(), null);
  await denied(outsider.manage("invite", { invite: removed.invite }), "INVITE");
});
test("wrong city, closed venue, full table and expired invitation fail safely", async (t) => {
  const { host, user, guest, advance, invite, db } = await fixture(t);
  const other = await user();
  await denied(
    other.manage("create", { restaurant_id: "R013", label: "A" }),
    "LOCATION",
  );
  await denied(guest({ city: "Pune" }), "LOCATION");
  for (let i = 0; i < 9; i++) await guest({}, "Guest " + i);
  await denied(guest({}, "Extra"), "FULL");
  advance(7200000);
  assert.equal(await host.group(), null);
  await denied(other.manage("invite", { invite }), "INVITE");
  db.prune();
  assert.equal(db.get("SELECT count(*) AS n FROM group_members").n, 0);
});
test("group membership survives database reopen", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "twiggy-group-"));
  const path = join(folder, "test.sqlite");
  let db = store(path);
  t.after(() => {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const host = db.authenticate((await db.register(base)).token);
  db.run(
    "INSERT INTO group_rooms(id,host,restaurant,expires) VALUES(?,?,?,?)",
    "test",
    host,
    "R085",
    Date.now() + 300000,
  );
  db.run(
    "INSERT INTO group_members(uid,room,seat,label) VALUES(?,?,?,?)",
    host,
    "test",
    1,
    "Sam",
  );
  db.close();
  db = store(path);
  assert.equal(
    db.get("SELECT uid FROM group_members WHERE room='test'").uid,
    host,
  );
});

test("members follow a group order after leaving, in chat too, and strangers never see it", async (t) => {
  const { host, guest, edit, params, preview, place, user, db } =
    await fixture(t);
  const jo = await guest();
  const gone = await guest({}, "Kim");
  await edit(jo, "D2102");
  await gone.manage("leave", await params());
  const order = await place((await preview()).confirmation_id);
  const say = async (who, text) => {
    const r = await fetch(who.base + "/api/chat", {
      method: "POST",
      headers: who.headers,
      body: JSON.stringify({ text, personal: true }),
    });
    return JSON.parse((await r.text()).trim().split("\n").at(-1));
  };
  await jo.manage("leave", await params());
  assert.equal(await jo.group(), null);
  assert.equal((await jo.request("orders")).length, 1);
  for (const text of [
    "track my order",
    "where is my order",
    "track my order from sweet corner 85",
  ]) {
    const r = await say(jo, text);
    assert.equal(r.kind, "tracking", r.text);
    assert.match(r.text, /group order from Sweet Corner 85 is placed/);
  }
  for (const text of [
    "cancel my order",
    "cancel my order from sweet corner 85",
  ]) {
    const r = await say(jo, text);
    assert.equal(r.kind, "refuse", r.text);
    assert.match(r.text, /only they can cancel/);
  }
  assert.equal((await host.request("orders"))[0].status, "PLACED");
  for (const outsider of [gone, await user()])
    assert.deepEqual(await outsider.request("orders"), []);
  // The host sees one entry, with the real order ID.
  const own = await host.request("orders");
  assert.deepEqual(
    own.map((o) => o.order_id),
    [order.order_id],
  );
  // A member's own order is still the one that "cancel my order" means.
  await say(jo, "order gulab jamun");
  assert.equal((await say(jo, "yes")).kind, "placed");
  assert.equal((await say(jo, "track my order")).text.split("\n").length, 3);
  assert.equal((await say(jo, "cancel my order")).kind, "cancelled");
  assert.equal((await jo.request("orders")).length, 2);
  assert.equal(db.get("SELECT count(*) n FROM group_orders").n, 1);
});
test("an older database gains progress for group orders already placed", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "twiggy-joined-"));
  const path = join(folder, "test.sqlite");
  let db = store(path);
  t.after(() => {
    db.close();
    rmSync(folder, { recursive: true, force: true });
  });
  const host = db.authenticate((await db.register(base)).token);
  const jo = db.authenticate((await db.register(base)).token);
  db.run(
    "INSERT INTO orders(id,uid,snapshot,placed) VALUES('o1',?,?,?)",
    host,
    JSON.stringify({ group_id: "g", total: 9, address: "Private" }),
    Date.now(),
  );
  db.run(
    "INSERT INTO group_rooms(id,host,restaurant,expires,order_id) VALUES('g',?,'R085',?,'o1')",
    host,
    Date.now() + 300000,
  );
  for (const [seat, uid] of [host, jo].entries())
    db.run(
      "INSERT INTO group_members(uid,room,seat,label) VALUES(?,'g',?,'x')",
      uid,
      seat + 1,
    );
  db.run("DROP TABLE group_orders");
  db.close();
  db = store(path, Date.now, 30000, { existing: true });
  assert.equal(db.joinedOrders(jo)[0].total, 9);
  assert.equal(db.joinedOrders(jo)[0].address, undefined);
  assert.deepEqual(db.joinedOrders(host), []);
});
