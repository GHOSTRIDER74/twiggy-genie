import { resetContext } from "../dialogue.js";
import { chatConflict } from "../explore.js";
import { Problem } from "../catalog.js";
import {
  nextStop,
  planStops,
  position,
  queueStop,
  spent,
  stopFor,
  syncStop,
  tripLabel,
  tripView,
} from "../trip.js";
import { answer, ask, refuse, review } from "./replies.js";

// Bring the next restaurant's order into the empty cart for its own review.
export async function advance(t, lead, extra = {}) {
  const { state, call } = t;
  const { trip } = state;
  const { filters } = state;
  resetContext(state);
  const stop = nextStop(trip);
  if (!stop) {
    const view = tripView(trip);
    delete state.trip;
    const placed = trip.stops.filter((s) => s.status === "placed");
    return answer(
      extra.order ? "placed" : "empty",
      lead +
        (placed.length > 1
          ? " That’s all " +
            placed.length +
            " orders, ₹" +
            spent(trip) +
            " together."
          : ""),
      { ...extra, trip: view },
    );
  }
  stop.status = "now";
  state.filters = { ...filters };
  if (trip.limit != null) {
    const left = trip.limit - spent(trip);
    if (left > 0) state.filters.max_price = left;
  }
  let reply;
  try {
    if (stop.text) reply = await t.again(stop.text);
    else {
      const [main, ...rest] = stop.items.map(({ dish_id, quantity }) => ({
        dish_id,
        quantity,
      }));
      const current = await call("view_cart");
      reply = await preview(
        t,
        await call("add_to_cart", {
          ...main,
          additional_items: rest,
          expected_revision: current.revision,
        }),
      );
    }
  } catch (e) {
    if (!(e instanceof Problem)) throw e;
    stop.status = "skipped";
    reply = refuse(
      "I couldn’t start the order from " +
        stop.restaurant +
        ". " +
        e.message +
        ".",
    );
  }
  return {
    ...reply,
    ...extra,
    grounded: true,
    text: lead + "\n\n" + reply.text,
    ...(reply.cardLead && { cardLead: lead + "\n" + reply.cardLead }),
  };
}

export function together(t) {
  const { state } = t;
  const view = tripView(state.trip);
  return view.partial
    ? ""
    : " Together they come to ₹" + view.total + ", with a yes for each order.";
}

// Keep a dish from another restaurant as the next order.
export async function queue(t, cart, dish, quantity) {
  const { state, profile } = t;
  const limit = state.filters?.max_price ?? Infinity;
  const waiting = (state.trip?.stops ?? []).reduce(
    (n, s) => n + (s.status === "next" ? (s.total ?? 0) : 0),
    cart.total,
  );
  if (
    dish.price * quantity > profile.budget ||
    waiting + dish.price * quantity > limit
  )
    return refuse(
      "That would exceed your ₹" +
        Math.min(limit, profile.budget) +
        " limit. Your cart is unchanged.",
    );
  if (!queueStop(state, cart, dish, quantity))
    return refuse(
      "I can line up three orders at a time. Place or skip one first.",
    );
  if (limit !== Infinity) state.trip.limit ??= limit;
  const reply = await preview(t, cart);
  const { restaurant } = state.trip.stops.find(
    (s) => s.status === "next" && s.restaurant_id === dish.restaurant_id,
  );
  return {
    ...reply,
    grounded: true,
    text:
      dish.name +
      " from " +
      restaurant +
      " will be a separate order, because each cart holds one restaurant." +
      together(t) +
      "\n\n" +
      reply.text,
  };
}

// Split one request over the fewest restaurants that can cover it.
export async function link(t, wants, cart, filters) {
  const { ctx, state, call, profile } = t;
  const limit = filters.max_price ?? Infinity;
  const missing = wants.filter((w) => w.query && !w.kitchens.size);
  const exact = wants.filter(
    (w) =>
      w.kitchens.size &&
      w.query &&
      !/\b(?:show|suggest|recommend|options|ideas|find|browse)\b/.test(
        w.clause,
      ),
  );
  const loose = wants.filter((w) => w.kitchens.size && !exact.includes(w));
  if (exact.some((w) => w.quantity < 1 || w.quantity > 99))
    return ask("How many portions of each dish would you like?");
  if (cart.items.some((d) => chatConflict(d, filters)))
    return refuse(
      "An item in your cart conflicts with your new preferences. Clear the cart first.",
    );
  // Leave enough of a shared limit for the dishes still to be chosen.
  let least = 0;
  if (limit !== Infinity)
    for (const w of loose) {
      const { restaurants } = await call("search_restaurants", {
        ...filters,
        query: w.query,
        cuisine: w.query ? undefined : w.cuisine,
      });
      const prices = restaurants.map((r) => r.min_price);
      if (prices.length) least += Math.min(...prices) * w.quantity;
    }
  const settings = {
    call,
    filters: { ...filters, query: undefined },
    cart,
    budget: profile.budget,
    signals: ctx.memory?.signals() ?? {},
  };
  const share = (limit / wants.length) * loose.length;
  let plan = await planStops(exact, {
    ...settings,
    limit: least ? limit - Math.max(least, share) : limit,
  });
  if (plan.failed.length && least)
    plan = await planStops(exact, { ...settings, limit: limit - least });
  if (plan.total > limit)
    return refuse(
      "Together those come to at least ₹" +
        plan.total +
        ", above your ₹" +
        limit +
        " limit. Your cart is unchanged.",
    );
  const names = (list) => [...new Set(list.map((w) => w.name))].join(" or ");
  const notes = [
    missing.length &&
      "No menu here lists " +
        names(missing) +
        ", so I left " +
        (missing.length > 1 ? "them" : "it") +
        " out.",
    plan.failed.length &&
      "I couldn’t find " +
        names(plan.failed) +
        (plan.failed.some((w) => w.restaurant)
          ? " at the restaurant you named"
          : " in " + profile.city + " that fits your preferences and limits") +
        ".",
  ].filter(Boolean);
  const known = cart.items.length
    ? plan.stops.filter((rows) => rows[0].restaurant_id === cart.restaurant.id)
    : [];
  const others = plan.stops.filter((rows) => !known.includes(rows));
  const stops = [
    ...others.map((rows) => stopFor(rows)),
    ...loose.map((w) => ({
      status: "next",
      label: w.name,
      cuisine: [...w.kitchens][0],
      text: w.clause.replace(/^(?:also|then) /, ""),
    })),
  ];
  if (!stops.length && !known.length)
    return answer("refuse", notes.join(" ") + " Your cart is unchanged.", {
      browse: "Show other dishes",
    });
  let current = cart;
  if (known.length)
    for (const d of known[0])
      current = await call("add_to_cart", {
        dish_id: d.id,
        quantity: d.quantity,
        expected_revision: current.revision,
      });
  const pending = (state.trip?.stops ?? []).filter((s) => s.status === "next");
  const all = [
    ...(current.items.length ? [stopFor(current.items, "now")] : []),
    ...pending,
    ...stops,
  ];
  if (all.length > 3) {
    const extra = all.splice(3);
    notes.push(
      "I can line up three orders at a time, so " +
        extra.map((s) => s.label ?? s.items[0].name).join(" and ") +
        " can wait.",
    );
  }
  state.trip = { stops: all, ...(limit !== Infinity && { limit }) };
  state.filters = filters;
  const lead = (
    all.length > 1
      ? "This takes " +
        all.length +
        " orders, because no single restaurant sells everything here.\n" +
        all
          .map(
            (s, i) =>
              i +
              1 +
              ". " +
              (s.items
                ? tripLabel(s) + " from " + s.restaurant + ", ₹" + s.total
                : s.label + ", to choose together"),
          )
          .join("\n") +
        "\n" +
        together(t).trim()
      : ""
  ).trim();
  const intro = [lead, ...notes].filter(Boolean).join("\n");
  if (!current.items.length) {
    const reply = await advance(t, intro);
    return intro ? reply : { ...reply, text: reply.text.trim() };
  }
  const reply = await preview(t, current);
  return {
    ...reply,
    grounded: true,
    text: (intro ? intro + "\n\n" : "") + reply.text,
  };
}

export async function edit(t, args) {
  const { call, cart } = t;
  return call("add_to_cart", { expected_revision: cart.revision, ...args });
}

export async function preview(t, c) {
  const { state, call } = t;
  if (!c.items.length)
    return answer(
      "empty",
      "Your cart is empty. What would you like to eat?",
      nextStop(state.trip) && { prompts: ["Next order"] },
    );
  const filters = state.filters ?? {};
  if (
    c.total > (filters.max_price ?? Infinity) ||
    c.items.some((d) => chatConflict(d, filters))
  )
    return refuse(
      "Your cart no longer fits this chat’s limits. Remove the conflicting items or clear the cart.",
    );
  const p = await call("preview_order", { expected_revision: c.revision });
  state.preview = p;
  syncStop(state.trip, p);
  return review(p, false, position(state.trip));
}

export async function changeCount(t, item, by) {
  const { state, profile, cart } = t;
  const quantity = Math.max(0, item.quantity + by);
  const limit = Math.min(profile.budget, state.filters?.max_price ?? Infinity);
  if (by > 0 && cart.total + item.price * by > limit)
    return refuse(
      "That quantity would exceed your ₹" +
        limit +
        " limit. Your cart hasn’t changed.",
    );
  if (quantity > 99)
    return ask("How many portions would you like, from 1 to 99?");
  return preview(t, await edit(t, { dish_id: item.id, quantity, mode: "set" }));
}
