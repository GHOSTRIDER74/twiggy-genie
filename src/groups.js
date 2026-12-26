import { createHash } from "node:crypto";
import { z } from "zod";
import { id } from "./store.js";
import {
  byDish,
  byRestaurant,
  compatible,
  ensure,
  matches,
} from "./catalog.js";

const lifetime = 2 * 60 * 60 * 1000;
const digest = (value) => createHash("sha256").update(value).digest("hex");
const code = z.string().regex(/^[a-zA-Z0-9_-]{32}$/);
export const nickname = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .regex(/^[\p{L}\p{M}\d][\p{L}\p{M}\d .'-]*$/u);
const expected = {
  group_id: code,
  expected_revision: z.number().int().nonnegative(),
};
const members = (db, g) =>
  db.all("SELECT * FROM group_members WHERE room=? ORDER BY seat", g.id);
const venue = (g) => byRestaurant.get(g.restaurant);

export function currentRoom(db, uid) {
  return db.get(
    `SELECT g.*, m.seat FROM group_rooms g
 JOIN group_members m ON m.room=g.id WHERE m.uid=? AND g.expires>?`,
    uid,
    db.clock(),
  );
}
function status(db, g) {
  return g.order_id ? db.history(g.host, g.order_id)[0].status : "OPEN";
}
export function groupMarker(db, uid) {
  const g = currentRoom(db, uid);
  return g ? { id: g.id, revision: g.revision, status: status(db, g) } : null;
}
function notify(db, ids) {
  // The transaction is synchronous. Subscribers read the committed state only.
  queueMicrotask(() => {
    for (const uid of ids) db.groupEvents.emit(uid);
  });
}
function change(db, g, departed = []) {
  db.run(
    "DELETE FROM previews WHERE uid=? AND token IN (SELECT token FROM group_approvals WHERE room=?)",
    g.host,
    g.id,
  );
  db.run("UPDATE group_rooms SET revision=revision+1 WHERE id=?", g.id);
  notify(db, [...members(db, g).map((m) => m.uid), ...departed]);
}
export function roomFor(db, uid, groupId, hostOnly = false) {
  const g = currentRoom(db, uid);
  ensure(
    g && g.id === groupId,
    "GROUP",
    "This group is unavailable or your membership ended.",
    403,
  );
  if (hostOnly)
    ensure(uid === g.host, "HOST", "Only the host can do that.", 403);
  return g;
}
function open(g) {
  ensure(!g.order_id, "FINISHED", "This group has already checked out.", 409);
  ensure(venue(g)?.is_open, "CLOSED", "This restaurant is closed.");
}
function checkRevision(g, revision) {
  ensure(
    g.revision === revision,
    "STALE",
    "The group changed. Check the latest cart before trying again.",
    409,
  );
}
function roster(db, g) {
  return members(db, g).map((m) => ({
    ...m,
    profile: db.user(m.uid).profile,
    cart: JSON.parse(m.cart),
  }));
}
function restrictions(people) {
  return new Set(people.flatMap((m) => m.profile.allergens));
}
function allowed(d, host, participant, allergens) {
  return (
    compatible(d, host) &&
    compatible(d, participant) &&
    !d.allergens.some((a) => allergens.has(a))
  );
}

// Build a host-owned checkout input from current catalogue IDs. The standard
// commerce summary then checks the venue, host profile, ETA and whole budget.
export function groupInput(db, g) {
  open(g);
  const host = db.user(g.host),
    people = roster(db, g),
    allergens = restrictions(people);
  const cart = [],
    counts = new Map();
  for (const m of people) {
    ensure(
      m.profile.city === venue(g).city,
      "LOCATION",
      "Everyone must be in the delivery city.",
    );
    let subtotal = 0;
    for (const line of m.cart) {
      const d = byDish.get(line.dish_id);
      ensure(
        d && d.restaurant_id === g.restaurant,
        "MIXED",
        "Choose a dish from this group's restaurant.",
      );
      ensure(
        allowed(d, host.profile, m.profile, allergens),
        "UNSAFE",
        "This dish conflicts with a group restriction. Choose another dish.",
      );
      counts.set(d.id, (counts.get(d.id) ?? 0) + line.quantity);
      ensure(
        counts.get(d.id) <= 99,
        "QUANTITY",
        "Choose up to 99 portions of each dish across the group.",
      );
      subtotal += d.price * line.quantity;
      cart.push({ ...line, seat: m.seat, diner: m.label });
    }
    ensure(
      subtotal <= m.profile.budget,
      "BUDGET",
      "Your items exceed your personal budget.",
    );
  }
  return { ...host, cart, revision: g.revision, group_id: g.id };
}
export function myLines(db, g, uid, revision) {
  open(g);
  checkRevision(g, revision);
  return JSON.parse(
    db.get("SELECT cart FROM group_members WHERE uid=? AND room=?", uid, g.id)
      .cart,
  );
}
export function saveLines(db, g, uid, rows) {
  db.run(
    "UPDATE group_members SET cart=? WHERE room=? AND uid=?",
    JSON.stringify(rows),
    g.id,
    uid,
  );
  change(db, g);
  return groupInput(db, { ...g, revision: g.revision + 1 });
}
export function finishGroup(db, g, orderId) {
  db.run(
    "UPDATE group_rooms SET order_id=?, invite_hash=NULL WHERE id=?",
    orderId,
    g.id,
  );
  // Members keep following the order after they close or leave the group.
  for (const m of members(db, g))
    if (m.uid !== g.host)
      db.run("INSERT INTO group_orders VALUES(?,?)", m.uid, orderId);
  change(db, g);
}
function lookup(db, token) {
  const g = db.get(
    "SELECT * FROM group_rooms WHERE invite_hash=? AND expires>? AND order_id IS NULL",
    digest(token),
    db.clock(),
  );
  ensure(
    g,
    "INVITE",
    "That invitation is no longer active. Ask the host for a new link.",
    404,
  );
  open(g);
  return g;
}
function basic(g) {
  const { name, city, id, cuisine, rating } = venue(g);
  return {
    restaurant: { id, name, city, cuisine, rating },
    expires: g.expires,
  };
}
export function groupInfo(db, uid, g) {
  const people = roster(db, g),
    me = people.find((m) => m.uid === uid);
  const host = db.user(g.host).profile;
  const data = {
    ...basic(g),
    ...groupMarker(db, uid),
    host: uid === g.host,
    seat: g.seat,
    members: people.map(({ label, seat }) => ({ label, seat })),
  };
  if (g.order_id) {
    const { items, total, eta_minutes } = db.history(g.host, g.order_id)[0];
    return { ...data, cart: { items, total, eta_minutes } };
  }
  const allergens = restrictions(people);
  return {
    ...data,
    menu: matches(venue(g), host).filter(
      (d) =>
        allowed(d, host, me.profile, allergens) && d.price <= me.profile.budget,
    ),
  };
}
function available(db, uid) {
  db.run("DELETE FROM group_rooms WHERE expires<=?", db.clock());
  ensure(
    !currentRoom(db, uid),
    "GROUP_ACTIVE",
    "Leave your current group before joining another.",
    409,
  );
}
function addMember(db, g, uid, label, seat) {
  db.run(
    "INSERT INTO group_members(uid,room,seat,label) VALUES(?,?,?,?)",
    uid,
    g.id,
    seat,
    label,
  );
}
function rotate(db, g) {
  const invite = id();
  db.run(
    "UPDATE group_rooms SET invite_hash=? WHERE id=?",
    digest(invite),
    g.id,
  );
  return { invite };
}

export function groupRoutes(app, db, readCart) {
  app.get("/api/groups/current", (req, res) => {
    const g = currentRoom(db, req.uid);
    if (!g) return res.json({ group: null });
    const group = groupInfo(db, req.uid, g);
    if (!g.order_id) group.cart = readCart(req.uid, g.id);
    res.json({ group });
  });
  // The web panel and deterministic chat commands use identical schemas and transactions.
  const actions = new Map();
  function manage(uid, route, body) {
    const { schema, handler } = actions.get(route);
    const args = schema.parse(body);
    return db.tx(() => handler(uid, args));
  }
  function post(route, schema, handler) {
    actions.set(route, { schema: z.strictObject(schema), handler });
    app.post("/api/groups/" + route, (req, res) => {
      res.json(manage(req.uid, route, req.body));
    });
  }
  post(
    "create",
    { restaurant_id: z.string().max(12), label: nickname },
    (uid, a) => {
      available(db, uid);
      const p = db.user(uid).profile,
        r = byRestaurant.get(a.restaurant_id);
      ensure(
        r?.is_open && p.city === r.city,
        "LOCATION",
        "Choose an open restaurant in your delivery city.",
      );
      ensure(
        matches(r, p).length,
        "UNSAFE",
        "Choose a restaurant with at least one compatible dish.",
      );
      const g = { id: id(), host: uid };
      db.run(
        "INSERT INTO group_rooms(id,host,restaurant,expires) VALUES(?,?,?,?)",
        g.id,
        uid,
        r.id,
        db.clock() + lifetime,
      );
      addMember(db, g, uid, a.label, 1);
      notify(db, [uid]);
      return { group_id: g.id, ...rotate(db, g) };
    },
  );
  post("invite", { invite: code }, (_, a) => basic(lookup(db, a.invite)));
  post("join", { invite: code, label: nickname }, (uid, a) => {
    available(db, uid);
    const g = lookup(db, a.invite),
      people = members(db, g);
    ensure(
      people.length < 10,
      "FULL",
      "This group already has ten diners.",
      409,
    );
    ensure(
      !people.some((m) => m.label.toLowerCase() === a.label.toLowerCase()),
      "NAME",
      "That name is taken. Choose a different one.",
      409,
    );
    addMember(db, g, uid, a.label, g.revision + 2);
    // A join cannot introduce a conflict with dishes already in the cart.
    groupInput(db, g);
    change(db, g);
    return { group_id: g.id };
  });
  post("rotate", expected, (uid, a) => {
    const g = roomFor(db, uid, a.group_id, true);
    open(g);
    checkRevision(g, a.expected_revision);
    change(db, g);
    return rotate(db, g);
  });
  post("remove", { ...expected, seat: z.number().int().min(2) }, (uid, a) => {
    const g = roomFor(db, uid, a.group_id, true);
    open(g);
    checkRevision(g, a.expected_revision);
    const member = members(db, g).find((m) => m.seat === a.seat);
    ensure(member, "MEMBER", "That guest has left.", 409);
    db.run("DELETE FROM group_members WHERE uid=?", member.uid);
    change(db, g, [member.uid]);
    return rotate(db, g);
  });
  post("leave", expected, (uid, a) => {
    const g = roomFor(db, uid, a.group_id);
    checkRevision(g, a.expected_revision);
    if (uid === g.host && !g.order_id) {
      change(db, g);
      db.run("DELETE FROM group_rooms WHERE id=?", g.id);
    } else {
      db.run("DELETE FROM group_members WHERE uid=?", uid);
      change(db, g, [uid]);
    }
    return { left: true };
  });
  return manage;
}
