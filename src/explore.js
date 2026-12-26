import { avoids } from "./guard.js";
import {
  byDish,
  byRestaurant,
  conflict,
  details,
  ensure,
  menus,
  restaurants,
} from "./catalog.js";
import { mealAt } from "./meals.js";
import { rankSuggestions } from "./memory.js";

// Share eligibility between catalogue badges and chat. Commerce revalidates each write.
export function chatConflict(d, f = {}) {
  return (
    conflict(d, {
      diet: f.diet ?? "nonveg",
      allergens: f.exclude_allergens ?? [],
      max_spice: f.max_spice,
    }) ||
    (avoids(d, f.avoid) ? "You asked to leave this out" : null) ||
    (d.spice_level < (f.min_spice ?? 0)
      ? "Below the requested spice level"
      : d.eta_minutes > (f.max_eta ?? Infinity)
        ? "Over the " + f.max_eta + " min limit"
        : null)
  );
}
export const elsewhere = (r, cart) =>
  !!cart.restaurant && cart.restaurant.id !== r.id;
function blocked(r, d, p, cart, f) {
  const cap = Math.min(p.budget, f.max_price ?? Infinity);
  if (!r.is_open) return "Restaurant closed";
  if (r.city !== p.city) return "Outside your delivery city";
  const reason = conflict(d, p) || chatConflict(d, f);
  if (reason) return reason;
  if (cart.items.some((x) => chatConflict(x, f)))
    return "Review the restrictions on your current cart";
  // A dish from another restaurant becomes its own order after this one.
  const held = elsewhere(r, cart) ? 0 : cart.total;
  if (held + d.price > cap) return "Over the ₹" + cap + " order limit";
  if (cart.items.some((x) => x.id === d.id && x.quantity >= 99))
    return "99 portion limit reached";
  return null;
}
function venue(r, p) {
  return details(r, r.city === p.city ? p : { city: r.city });
}
function topPicks(pool, prefs, meal) {
  const seen = new Set(),
    picks = [];
  for (const d of rankSuggestions(pool, prefs, undefined, meal)) {
    const name = d.name.split(" (")[0];
    if (seen.has(name)) continue;
    seen.add(name);
    picks.push(d);
    if (picks.length === 3) break;
  }
  return picks;
}

export function exploreCity(
  city,
  p,
  cart,
  f = {},
  prefs = {},
  now = Date.now(),
  favourites = [],
) {
  const pool = [];
  const rows = restaurants
    .filter((r) => r.city === city)
    .map((r) => {
      const info = venue(r, p);
      const dishes = menus.get(r.id).map((item) => {
        const d = {
          ...item,
          eta_minutes: item.prep_minutes + info.travel_minutes,
        };
        const reason = blocked(r, d, p, cart, f);
        if (!reason && !elsewhere(r, cart))
          pool.push({ ...d, cuisine: r.cuisine });
        return { ...d, reason };
      });
      return { ...info, dishes, separate: elsewhere(r, cart) };
    });
  const meal = mealAt(now);
  const shortlist = topPicks(pool, prefs, meal);
  const picks = shortlist.map((d) => d.id);
  return {
    city,
    restaurants: rows,
    picks,
    favourites,
    personalized: Object.values(prefs).some(Boolean),
    meal: shortlist.some((d) => meal.dishes.test(d.name))
      ? meal.name
      : undefined,
  };
}

export async function exploreTurn(ctx, cart, add) {
  const { explore: target, profile: p, call, state } = ctx;
  const r = byRestaurant.get(target.restaurant_id);
  const item = byDish.get(target.dish_id);
  ensure(
    r && (!target.dish_id || item?.restaurant_id === r.id),
    "DISH",
    "Please reopen the menu and select a valid listing.",
  );
  const info = venue(r, p);
  const f = state.filters ?? {};
  const d = item && {
    ...item,
    eta_minutes: item.prep_minutes + info.travel_minutes,
  };
  const title =
    r.name +
    " · " +
    r.city +
    " · " +
    r.cuisine +
    " · ★ " +
    r.rating +
    " · " +
    r.open_hours;
  const line = d
    ? d.name +
      " · ₹" +
      d.price +
      " · ★ " +
      d.rating +
      " · spice " +
      d.spice_level +
      "/5 · " +
      d.prep_minutes +
      " min prep · " +
      d.eta_minutes +
      " min estimated delivery\n" +
      (d.jain_friendly ? "Jain-friendly · " : "") +
      { veg: "Vegetarian", egg: "Egg", nonveg: "Non-veg" }[d.veg_type] +
      " · " +
      (d.allergens.length
        ? "Listed allergens include " +
          d.allergens.join(", ").replaceAll("_", " ")
        : "No allergens listed") +
      ". Cross-contact is unverified.\n"
    : "";
  const heading = title + "\n" + line;
  if (r.city !== p.city || !r.is_open)
    return {
      kind: "refuse",
      text:
        heading +
        (!r.is_open ? "This restaurant is closed. " : "") +
        "I can only order from open restaurants in " +
        p.city +
        ". Say “Show local options” to browse there.",
      browse: "Show local options",
    };
  const menu = await call("get_menu", { ...f, restaurant_id: r.id });
  const allowed = menu.dishes.filter((x) => !blocked(r, x, p, cart, f));
  const selected = d && allowed.find((x) => x.id === d.id);
  if (selected && target.action === "add") return add(selected);
  const picks = selected
    ? [selected]
    : topPicks(
        allowed.map((x) => ({ ...x, cuisine: r.cuisine })),
        ctx.memory.preferences(),
      );
  const reason =
    d &&
    !selected &&
    (blocked(r, d, p, cart, f) || "Unavailable on the current menu");
  if (!picks.length)
    return {
      kind: "refuse",
      text:
        heading +
        (reason || "No dishes here fit the cart and your limits") +
        ". Your cart is unchanged.",
    };
  state.choices = {
    revision: cart.revision,
    restaurant: r.name,
    items: picks,
    quantity: 1,
  };
  const list = picks
    .map(
      (x, i) =>
        i +
        1 +
        ". " +
        x.name +
        " · ₹" +
        x.price +
        " · " +
        x.eta_minutes +
        " min · spice " +
        x.spice_level +
        "/5",
    )
    .join("\n");
  return {
    kind: reason ? "refuse" : "details",
    text:
      heading +
      (reason ? reason + ". Alternatives from this menu\n" : "") +
      (d && !reason
        ? "Say “add it” to preview this dish."
        : list + "\nWhich option would you like to preview?"),
    options: picks.map((x) => x.name),
  };
}
