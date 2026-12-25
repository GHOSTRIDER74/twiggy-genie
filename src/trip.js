import { byDish, byRestaurant, menus } from "./catalog.js";
import { rankSuggestions } from "./memory.js";

// A trip is one request that needs several restaurants. The cart still holds
// one restaurant at a time, so every order gets its own preview and its own yes.
export const MAX_ORDERS = 3;
const open = (stop) => stop.status === "now" || stop.status === "next";
export const nextStop = (trip) => trip?.stops.find((s) => s.status === "next");
export const spent = (trip) =>
  trip.stops.reduce(
    (sum, s) => sum + (s.status === "placed" ? (s.total ?? 0) : 0),
    0,
  );

const sum = (items) => items.reduce((n, d) => n + d.price * d.quantity, 0);
export function stopFor(rows, status = "next") {
  const venue = byRestaurant.get(rows[0].restaurant_id);
  return {
    status,
    restaurant_id: venue.id,
    restaurant: venue.name,
    items: rows.map((d) => ({
      dish_id: d.id,
      name: d.name,
      price: d.price,
      quantity: d.quantity,
    })),
    total: sum(rows),
  };
}
export const tripLabel = (stop) =>
  stop.items
    ?.map((d) => (d.quantity > 1 ? d.quantity + " × " : "") + d.name)
    .join(", ") ?? stop.label;

// What the page draws. The current stop follows the live cart.
export function tripView(trip) {
  if (!trip || trip.stops.length < 2) return;
  const stops = trip.stops.map((s) => ({
    status: s.status,
    label: tripLabel(s),
    restaurant: s.restaurant,
    total: s.total,
    cuisine: s.cuisine,
    items: s.items?.map(({ name, price, quantity }) => ({
      name,
      price,
      quantity,
    })),
  }));
  const counted = trip.stops.filter((s) => s.status !== "skipped");
  return {
    stops,
    total: counted.reduce((n, s) => n + (s.total ?? 0), 0),
    partial: counted.some((s) => s.total == null),
  };
}
export function syncStop(trip, cart) {
  const stop = trip?.stops.find((s) => s.status === "now");
  if (!stop || !cart.items.length) return;
  Object.assign(stop, stopFor(cart.items, "now"));
  delete stop.text;
}
export function position(trip) {
  if (!trip || trip.stops.length < 2) return "";
  const kept = trip.stops.filter((s) => s.status !== "skipped");
  const at = kept.findIndex((s) => s.status === "now") + 1;
  return at && kept.length > 1 ? `Order ${at} of ${kept.length}. ` : "";
}

// Queue a dish from another restaurant behind the current cart.
export function queueStop(state, cart, dish, quantity) {
  const trip = (state.trip ??= { stops: [] });
  if (!trip.stops.some((s) => s.status === "now"))
    trip.stops.push(stopFor(cart.items, "now"));
  syncStop(trip, cart);
  const same = trip.stops.find(
    (s) => s.status === "next" && s.restaurant_id === dish.restaurant_id,
  );
  if (!same && trip.stops.filter(open).length >= MAX_ORDERS) return false;
  if (!same) trip.stops.push(stopFor([{ ...dish, quantity }]));
  else {
    const row = same.items.find((d) => d.dish_id === dish.id);
    if (row) row.quantity = Math.min(99, row.quantity + quantity);
    else
      same.items.push({
        dish_id: dish.id,
        name: dish.name,
        price: dish.price,
        quantity,
      });
    same.total = sum(same.items);
  }
  return true;
}

// "Skip the second one", "remove the gulab jamun order".
export function queuedStop(trip, raw) {
  const m = raw.match(
    /^(?:please )?(?:remove|drop|skip|cancel|forget|delete) (?:the |my )?(.+?)(?: (?:order|one))?(?: please)?$/,
  );
  if (!m || !trip) return;
  const words = m[1];
  if (/^(?:next|last|other|remaining)$/.test(words))
    return words === "last"
      ? trip.stops.findLast((s) => s.status === "next")
      : nextStop(trip);
  const n = { first: 0, second: 1, third: 2, 1: 0, 2: 1, 3: 2 }[words];
  const chosen =
    trip.stops[n] ??
    trip.stops.find((s) =>
      (tripLabel(s) + " " + (s.restaurant ?? "")).toLowerCase().includes(words),
    );
  return chosen?.status === "next" ? chosen : undefined;
}

// Cover the wanted dishes with as few restaurants as possible.
export async function planStops(
  wants,
  { call, filters, cart, limit, budget, signals },
) {
  const failed = [];
  const found = [];
  for (const want of wants) {
    const cap = Math.min(limit, budget);
    const { restaurants } = await call("search_restaurants", {
      ...filters,
      query: want.query,
      max_price: cap === Infinity ? undefined : Math.floor(cap / want.quantity),
      include_dishes: true,
    });
    const rows = restaurants
      .filter((r) => !want.restaurant || r.name === want.restaurant)
      .flatMap((r) =>
        r.matching_dishes
          .filter((d) => d.name.toLowerCase().includes(want.query))
          .map((d) => ({ ...d, cuisine: r.cuisine, quantity: want.quantity })),
      );
    if (rows.length) found.push({ want, rows });
    else failed.push(want);
  }
  function build(priority) {
    const held = new Map();
    if (cart.items.length) held.set(cart.restaurant.id, [...cart.items]);
    const stops = new Map();
    let left = found;
    while (left.length) {
      const venues = new Map();
      for (const { want, rows } of left) {
        const ranked = rankSuggestions(
          [...rows],
          signals.prefs ?? {},
          priority,
          undefined,
          signals,
        );
        for (const d of ranked) {
          const at = venues.get(d.restaurant_id) ?? new Map();
          const used =
            sum(held.get(d.restaurant_id) ?? []) + sum([...at.values()]);
          if (!at.has(want) && used + d.price * d.quantity <= budget)
            at.set(want, d);
          venues.set(d.restaurant_id, at);
        }
      }
      const options = [...venues]
        .filter(([, at]) => at.size)
        .map(([id, at]) => ({ id, at }));
      if (!options.length) break;
      const most = Math.max(...options.map((o) => o.at.size));
      const best = options.filter((o) => o.at.size === most);
      // Prefer the restaurant already in the cart, then the better first dish.
      const pick =
        best.find((o) => held.has(o.id)) ??
        best.find(
          (o) =>
            o.at.values().next().value ===
            rankSuggestions(
              best.map((b) => b.at.values().next().value),
              signals.prefs ?? {},
              priority,
              undefined,
              signals,
            )[0],
        );
      stops.set(pick.id, [...(stops.get(pick.id) ?? []), ...pick.at.values()]);
      left = left.filter(({ want }) => !pick.at.has(want));
    }
    return {
      stops: [...stops.values()],
      left: left.map(({ want }) => want),
      total: sum(cart.items) + sum([...stops.values()].flat()),
    };
  }
  let plan = build(signals.priority);
  if (plan.total > limit) plan = build("cheapest");
  // Keep the order in which the dishes were asked for.
  const at = (rows) =>
    Math.min(
      ...rows.map((d) =>
        wants.findIndex((w) => d.name.toLowerCase().includes(w.query)),
      ),
    );
  plan.stops.sort((a, b) => at(a) - at(b));
  return { ...plan, failed: [...failed, ...plan.left] };
}

export const sells = (restaurant_id, query) =>
  menus.get(restaurant_id).some((d) => d.name.toLowerCase().includes(query));
export const dishRow = (dish_id, quantity) => ({
  ...byDish.get(dish_id),
  quantity,
});
