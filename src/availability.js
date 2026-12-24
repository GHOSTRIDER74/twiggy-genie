import { similarity } from "./goals.js";
import { rankSuggestions } from "./memory.js";
import { restaurants, menus, details, compatible, within } from "./catalog.js";

// Explain the first empty intersection. This read-only scan can diagnose closed
// or incompatible listings, but only live MCP results may become choices.
export function diagnose({
  profile: p,
  query,
  cuisine,
  restaurant,
  local,
  rating,
  filters: f,
  count,
  available,
  cap,
}) {
  const where = " in " + p.city;
  const subject = query || cuisine || "dishes";
  let venues = restaurants.filter((r) => r.city === p.city);
  if (restaurant) {
    venues = venues.filter(
      (r) => r.name.toLowerCase() === restaurant.toLowerCase(),
    );
    if (!venues.length) return "I couldn’t find that restaurant" + where + ".";
    if (!venues[0].is_open) return venues[0].name + " is closed" + where + ".";
  }
  if (cuisine)
    venues = venues.filter((r) => r.cuisine.toLowerCase().includes(cuisine));
  let rows = venues.flatMap((r) =>
    menus
      .get(r.id)
      .filter((d) => !query || d.name.toLowerCase().includes(query))
      .map((d) => ({ r, d })),
  );
  const portion =
    count > 1 && cap !== Infinity
      ? " Your ₹" +
        cap +
        " limit leaves ₹" +
        Math.max(0, Math.floor(available / count)) +
        " per portion for " +
        count +
        "."
      : "";
  if (!rows.length) {
    const prefix = restaurant
      ? restaurant + " doesn’t list "
      : "No menu lists ";
    return prefix + subject + where + "." + portion;
  }
  if (local) rows = rows.filter((x) => x.r.id === local);
  if (!rows.length)
    return (
      "Your cart’s restaurant doesn’t list " +
      subject +
      ". Each order must come from one restaurant."
    );
  rows = rows.filter((x) => x.r.is_open);
  if (!rows.length)
    return "Every restaurant listing " + subject + where + " is closed.";
  rows = rows.filter((x) => x.r.rating >= (rating ?? 0));
  if (!rows.length)
    return (
      "No open restaurant serving " +
      subject +
      where +
      " meets the " +
      rating +
      " star minimum."
    );
  rows = rows.filter(
    ({ d }) =>
      compatible(d, { ...p, max_spice: 5 }) &&
      compatible(d, { diet: f.diet, allergens: f.exclude_allergens ?? [] }),
  );
  if (!rows.length)
    return (
      "No open listing for " +
      subject +
      where +
      " fits your diet and allergen restrictions."
    );
  const max = Math.min(p.max_spice ?? 5, f.max_spice ?? 5);
  rows = rows.filter(
    ({ d }) => d.spice_level <= max && d.spice_level >= (f.min_spice ?? 0),
  );
  if (!rows.length)
    return (
      "No matching " +
      subject +
      where +
      " fits the requested heat and your spice limit of " +
      max +
      "/5."
    );
  const each = Math.min(...rows.map((x) => x.d.price));
  const cheapest = each * count;
  rows = rows.filter((x) => x.d.price <= f.max_price);
  if (!rows.length) {
    const fits = Math.floor(available / each);
    return (
      "The lowest matching price" +
      where +
      " is ₹" +
      cheapest +
      " for " +
      count +
      ". You have ₹" +
      Math.max(0, available) +
      " left." +
      portion +
      (fits > 0 && fits < count
        ? " At ₹" + each + " each, the budget covers " + fits + "."
        : "")
    );
  }
  const fastest = Math.min(
    ...rows.map(({ r, d }) => details(r, p).travel_minutes + d.prep_minutes),
  );
  if (fastest > f.max_eta)
    return (
      "The fastest matching " +
      subject +
      where +
      " takes " +
      fastest +
      " min, beyond your " +
      f.max_eta +
      " min limit."
    );
  return "I couldn’t find another matching dish" + where + within(cap) + ".";
}

// Only propose items returned by live tools. A smaller quantity needs a fresh selection.
export async function proposeAlternative({
  call,
  state,
  cart,
  options,
  targetRating,
  local,
  targetCuisine,
  query,
  available,
  count,
  priority,
  preferences,
  explanation,
}) {
  const similar_to = query ?? targetCuisine;
  let eligible = (
    await call("search_restaurants", {
      ...options,
      similar_to,
      query: undefined,
      min_rating: targetRating,
    })
  ).restaurants
    .filter((r) => !local || local === r.id)
    .filter(
      (r) =>
        (r.cuisine === "Desserts") ===
        (targetCuisine === "desserts" ||
          /jamun|custard|rasmalai|brownie|chikki|ice cream/.test(query ?? "")),
    );
  if (
    !eligible.length &&
    count > 1 &&
    available > 0 &&
    targetCuisine !== "desserts"
  ) {
    // Offer a smaller group only as a clearly labelled, read-only proposal.
    options.max_price = available;
    eligible = (
      await call("search_restaurants", {
        ...options,
        similar_to,
        cheapest_first: true,
        query: undefined,
        min_rating: targetRating,
      })
    ).restaurants.filter(
      (r) => (!local || local === r.id) && r.cuisine !== "Desserts",
    );
  }
  const alternatives = eligible.map((r) => ({
    ...r.best_match,
    cuisine: r.cuisine,
    venue: r.name,
  }));
  const fits = (d) => Math.min(count, Math.floor(available / d.price));
  const related = (d) => similarity(d, query, targetCuisine);
  rankSuggestions(alternatives, preferences, priority);
  alternatives.sort((a, b) => fits(b) - fits(a) || related(b) - related(a));
  const dish = alternatives[0];
  if (dish) {
    const portions = fits(dish);
    state.choices = {
      revision: cart.revision,
      items: [dish],
      quantity: portions,
      reason: "This alternative fits your limits and the available local menu.",
    };
    return {
      kind: "refuse",
      text:
        explanation +
        (portions < count
          ? " A smaller alternative would cover only "
          : " One alternative is ") +
        portions +
        " × " +
        dish.name +
        " from " +
        dish.venue +
        " for ₹" +
        dish.price * portions +
        " (" +
        dish.eta_minutes +
        " min). Choose option 1 to preview it.",
      options: [dish.name],
    };
  }
}
