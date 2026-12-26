import { z } from "zod";
import {
  byRestaurant,
  byDish,
  compatible,
  details,
  viewer,
  matches,
  search,
  ensure,
  diet,
  allergyList,
  spice,
  cities,
} from "./catalog.js";
import { id } from "./store.js";
import {
  roomFor,
  groupInput,
  groupInfo,
  myLines,
  saveLines,
  finishGroup,
} from "./groups.js";
const groupKey = z
  .string()
  .regex(/^[a-zA-Z0-9_-]{32}$/)
  .optional()
  .describe("Optional shared cart ID. Omit for the personal cart.");
const price = z.number().int().nonnegative();

const filters = {
  query: z.string().trim().max(100).optional(),
  veg: z.boolean().optional(),
  diet: diet.optional(),
  exclude_allergens: allergyList.optional(),
  min_price: price.optional(),
  max_price: price.optional(),
  min_spice: spice.optional(),
  max_spice: spice.optional(),
  max_eta: price.optional(),
};
const item = z.object({
  id: z.string(),
  name: z.string(),
  restaurant_id: z.string(),
  price,
  prep_minutes: price,
  rating: z.number(),
  spice_level: spice,
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  eta_minutes: price,
});
const restaurant = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: price,
  distance_km: z.number(),
  travel_minutes: price,
});
const cart = z.object({
  group_id: groupKey,
  items: z.array(
    item.extend({
      quantity: price,
      seat: price.optional(),
      diner: z.string().optional(),
    }),
  ),
  restaurant: restaurant.nullable(),
  total: price,
  budget: price.nullable().describe("Spending limit. null means none."),
  eta_minutes: price,
  revision: price,
});
const order = cart.extend({
  order_id: z.string(),
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  placed_at: price,
  address: z.string(),
});
const key = z.string().min(1).max(80);
const spec = (description, input, output, execute) => ({
  description,
  input: z.strictObject(input),
  output,
  execute,
});
function local(r, p) {
  ensure(
    r && r.city === p.city,
    "LOCATION",
    "This restaurant is outside your delivery city. You can read its menu but not order from it.",
    404,
  );
  return r;
}
function summarize(u) {
  const p = u.profile;
  let restaurant = null,
    total = 0,
    eta_minutes = 0;
  const items = u.cart.map(({ dish_id, quantity, seat, diner }) => {
    const d = byDish.get(dish_id);
    ensure(d, "DISH", "Unknown dish", 404);
    const r = local(byRestaurant.get(d.restaurant_id), p);
    ensure(r.is_open, "CLOSED", "This restaurant is closed");
    ensure(
      !restaurant || restaurant.id === r.id,
      "MIXED",
      "Use one restaurant per cart. Clear the cart to switch.",
    );
    ensure(
      compatible(d, p),
      "UNSAFE",
      "Dish conflicts with diet, allergens or spice tolerance",
    );
    ensure(
      quantity >= 1 && quantity <= 99,
      "QUANTITY",
      "Choose 1 to 99 portions",
    );
    restaurant = details(r, p);
    const eta = d.prep_minutes + restaurant.travel_minutes;
    eta_minutes = Math.max(eta_minutes, eta);
    total += d.price * quantity;
    return {
      ...d,
      quantity,
      eta_minutes: eta,
      ...(seat ? { seat, diner } : {}),
    };
  });
  ensure(
    total <= p.budget,
    "BUDGET",
    "Total ₹" +
      total +
      " exceeds your ₹" +
      p.budget +
      " budget. Change your profile to raise the limit.",
  );
  return {
    items,
    restaurant,
    total,
    eta_minutes,
    ...(u.group_id ? { group_id: u.group_id } : {}),
    budget: p.budget === Infinity ? null : p.budget,
    revision: u.revision,
  };
}
function track(db, u, a) {
  const result = db.history(u.uid, a.order_id)[0];
  ensure(result, "ORDER", "Order not found", 404);
  return result;
}
export const tools = {
  search_restaurants: spec(
    "Find local restaurants. Filters apply together to the same safe dish. Prices in INR, ETA in minutes. Closed venues hidden by default.",
    {
      ...filters,
      city: z.enum(cities).optional(),
      cuisine: z.string().trim().max(60).optional(),
      min_rating: z.number().min(0).max(5).optional(),
      open_only: z.boolean().optional(),
      include_dishes: z
        .boolean()
        .optional()
        .describe(
          "Include all matching dishes per venue for comparisons. Omit for compact results.",
        ),
      similar_to: z
        .string()
        .trim()
        .max(100)
        .optional()
        .describe(
          "Rank each eligible menu by similarity to this dish name when suggesting substitutes.",
        ),
      cheapest_first: z
        .boolean()
        .optional()
        .describe("Prefer the lowest priced eligible dish at each restaurant."),
    },
    z.object({
      restaurants: z.array(
        restaurant.extend({
          min_price: price,
          eta_minutes: price,
          best_match: item,
          matching_dishes: z.array(item).optional(),
        }),
      ),
    }),
    (_, u, a) => ({ restaurants: search(u.profile, a) }),
  ),
  get_menu: spec(
    "Read compatible menu items with dish IDs and ETA. Any city can be read, but orders only work in the profile city. Include group_id for the shared venue and group restrictions.",
    { restaurant_id: key, group_id: groupKey, ...filters },
    z.object({ restaurant, dishes: z.array(item) }),
    (db, u, a) => {
      const r = byRestaurant.get(a.restaurant_id);
      ensure(r, "RESTAURANT", "Restaurant not found", 404);
      if (a.group_id) {
        const g = roomFor(db, u.uid, a.group_id);
        ensure(
          g.restaurant === r.id && !g.order_id,
          "GROUP",
          "Choose the current open group restaurant.",
        );
        const p = db.user(g.host).profile;
        const eligible = new Set(groupInfo(db, u.uid, g).menu.map((d) => d.id));
        return {
          restaurant: details(r, p),
          dishes: matches(r, p, a).filter((d) => eligible.has(d.id)),
        };
      }
      const p = viewer(r, u.profile);
      return { restaurant: details(r, p), dishes: matches(r, p, a) };
    },
  ),
  add_to_cart: spec(
    "Add portions (default 1). mode set sets absolute quantity, 0 removes. replace_dish_id swaps atomically. mode clear empties cart. For a group, pass group_id and expected_revision. Only your own lines can change.",
    {
      group_id: groupKey,
      dish_id: key.optional(),
      quantity: z.number().int().min(0).max(99).default(1),
      mode: z.enum(["add", "set", "clear"]).default("add"),
      replace_dish_id: key.optional(),
      additional_items: z
        .array(
          z.strictObject({
            dish_id: key,
            quantity: z.number().int().min(1).max(99),
          }),
        )
        .max(4)
        .optional()
        .describe(
          "Extra portions to add atomically with the main dish, add mode only.",
        ),
      expected_revision: price.optional(),
    },
    cart,
    (db, u, a) => {
      const group = a.group_id ? roomFor(db, u.uid, a.group_id) : null;
      const rowsBefore = group
        ? myLines(db, group, u.uid, a.expected_revision)
        : u.cart;
      ensure(
        group ||
          a.expected_revision == null ||
          u.revision === a.expected_revision,
        "STALE",
        "Cart changed. Check your cart again.",
        409,
      );
      const next = new Map(rowsBefore.map((i) => [i.dish_id, i.quantity]));
      if (a.mode === "clear") {
        ensure(
          !a.dish_id && !a.replace_dish_id && !a.additional_items?.length,
          "INPUT",
          "Clear the cart separately from item edits.",
        );
        next.clear();
      } else {
        ensure(
          a.dish_id && byDish.has(a.dish_id),
          "DISH",
          "Select a valid dish",
        );
        if (a.replace_dish_id) {
          ensure(
            a.quantity > 0,
            "INPUT",
            "A swap requires a positive replacement quantity.",
          );
          ensure(
            next.delete(a.replace_dish_id),
            "MISSING",
            "Item is no longer in the cart",
          );
        }
        if (!a.quantity)
          ensure(
            next.delete(a.dish_id),
            "MISSING",
            "Item is no longer in the cart",
          );
        else
          next.set(
            a.dish_id,
            a.quantity + (a.mode === "set" ? 0 : (next.get(a.dish_id) ?? 0)),
          );
      }
      if (a.additional_items?.length) {
        ensure(
          a.mode === "add" && a.quantity > 0 && !a.replace_dish_id,
          "INPUT",
          "Use add mode for multiple items.",
        );
        for (const extra of a.additional_items) {
          next.set(
            extra.dish_id,
            (next.get(extra.dish_id) ?? 0) + extra.quantity,
          );
        }
      }
      const rows = Array.from(next, ([dish_id, quantity]) => ({
        dish_id,
        quantity,
      }));
      if (group) return summarize(saveLines(db, group, u.uid, rows));
      const result = summarize({ ...u, cart: rows, revision: u.revision + 1 });
      db.save(u, rows);
      return result;
    },
  ),
  view_cart: spec(
    "Read the personal cart or a joined group cart and revision.",
    { group_id: groupKey },
    cart,
    (db, u, a) =>
      summarize(
        a.group_id ? groupInput(db, roomFor(db, u.uid, a.group_id)) : u,
      ),
  ),
  preview_order: spec(
    "Show this summary to the user. Ask for explicit approval. Previews expire in 5 minutes. Above ₹2,000 ask again after the first approval.",
    { group_id: groupKey, expected_revision: price.optional() },
    cart.extend({
      confirmation_id: key,
      expires_at: price,
      requires_extra_confirmation: z.boolean(),
      address: z.string(),
    }),
    (db, u, a) => {
      if (a.group_id) {
        u = groupInput(db, roomFor(db, u.uid, a.group_id, true));
        ensure(
          a.expected_revision === u.revision,
          "STALE",
          "Review the latest group cart.",
          409,
        );
      }
      ensure(u.cart.length, "EMPTY", "Your cart is empty");
      ensure(
        a.expected_revision == null || u.revision === a.expected_revision,
        "STALE",
        "Cart changed. Check your cart again.",
        409,
      );
      const summary = summarize(u),
        token = id(),
        expires = db.clock() + 300000,
        high = summary.total > 2000;
      db.run(
        "INSERT OR REPLACE INTO previews VALUES(?,?,?,?,?)",
        u.uid,
        token,
        u.revision,
        expires,
        Number(high),
      );
      if (a.group_id)
        db.run(
          "INSERT INTO group_approvals(token,room) VALUES(?,?)",
          token,
          a.group_id,
        );
      return {
        ...summary,
        confirmation_id: token,
        expires_at: expires,
        requires_extra_confirmation: high,
        address: u.profile.address,
      };
    },
  ),
  place_order: spec(
    "Only after approval of preview_order. Above ₹2,000 the first attempt returns CONFIRM_AGAIN. Ask again then retry the same id with confirm_high_value true.",
    {
      group_id: groupKey,
      confirmation_id: key,
      confirm_high_value: z.boolean().optional(),
    },
    order,
    (db, u, a) => {
      const group = a.group_id ? roomFor(db, u.uid, a.group_id, true) : null;
      if (group) u = groupInput(db, group);
      const t = db.get(
        "SELECT p.*,g.room FROM previews p LEFT JOIN group_approvals g ON g.token=p.token WHERE uid=? AND p.token=? AND revision=? AND expires>?",
        u.uid,
        a.confirmation_id,
        u.revision,
        db.clock(),
      );
      ensure(
        t && (t.room ?? undefined) === a.group_id && u.cart.length,
        "PREVIEW",
        "Missing, expired or changed preview. Review again.",
        409,
      );
      const summary = summarize(u);
      if (summary.total > 2000) {
        if (t.high === 1) {
          db.run("UPDATE previews SET high=2 WHERE uid=?", u.uid);
          return { challenge: true };
        }
        ensure(
          a.confirm_high_value === true,
          "CONFIRM_AGAIN",
          "Please explicitly confirm this high-value order again.",
          409,
        );
      }
      const order_id = id();
      db.run(
        "INSERT INTO orders(id,uid,snapshot,placed) VALUES(?,?,?,?)",
        order_id,
        u.uid,
        JSON.stringify({ ...summary, address: u.profile.address }),
        db.clock(),
      );
      if (group) finishGroup(db, group, order_id);
      else db.save(u, []);
      return track(db, u, { order_id });
    },
  ),
  track_order: spec(
    "Track your order by ID or latest if omitted.",
    { order_id: key.optional() },
    order,
    track,
  ),
  cancel_order: spec(
    "Cancel a specific order before preparation starts.",
    { order_id: key },
    order,
    (db, u, a) => {
      const o = track(db, u, a);
      ensure(
        ["PLACED", "ACCEPTED"].includes(o.status),
        "TOO_LATE",
        "This order can no longer be cancelled",
        409,
      );
      db.run(
        "UPDATE orders SET cancelled=1 WHERE uid=? AND id=?",
        u.uid,
        a.order_id,
      );
      return track(db, u, a);
    },
  ),
};
export function invoke(db, uid, name, input) {
  const tool = Object.hasOwn(tools, name) && tools[name];
  ensure(tool, "TOOL", "Unknown action", 404);
  const args = tool.input.parse(input);
  const result = db.tx(() => {
    const out = tool.execute(db, db.user(uid), args);
    return out.challenge ? out : tool.output.parse(out);
  });
  // The challenge transition must commit even though no order was created.
  ensure(
    !result.challenge,
    "CONFIRM_AGAIN",
    "Please confirm this order over ₹2,000 a second time.",
    409,
  );
  return result;
}
