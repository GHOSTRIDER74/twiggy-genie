import { fitsGoals } from "../goals.js";
import { rankSuggestions } from "../memory.js";
import { splitWants } from "../intent.js";
import { sells } from "../trip.js";
import { link, edit, preview } from "./basket.js";

// Search the menus with every limit applied.
export async function search(t) {
  const {
    ctx,
    call,
    raw,
    s,
    filters,
    cap,
    context,
    plan,
    query,
    targetRestaurant,
    targetRating,
    targetCuisine,
    browsing,
    changing,
    current,
    count,
    available,
  } = t;
  const options = {
    ...filters,
    max_price: Math.max(
      0,
      Math.min(
        Math.floor(available / count),
        changing && /cheaper|less expensive/.test(s)
          ? current.price - 1
          : Infinity,
      ),
    ),
    query: targetRestaurant || query,
  };
  const priority =
    /cheapest|\bcheap\b|affordable|lowest price|sabse sasta|\bbroke\b/.test(raw)
      ? "cheapest"
      : /fastest|quickest|\bquickly\b|\basap\b|urgent|as soon as possible|sabse jaldi/.test(
            raw,
          ) ||
          (context.occasion === "short break" &&
            (!plan || plan.priority === "any"))
        ? "fastest"
        : /highest rated|best rated|top[- ]rated/.test(raw)
          ? "highest rated"
          : plan?.priority !== "any"
            ? plan?.priority
            : undefined;
  if (plan)
    ctx.explain?.({
      dish: query,
      cuisine: targetCuisine,
      portions: count,
      budget: cap,
      max_eta: filters.max_eta,
      priority,
    });
  const { restaurants } = await call("search_restaurants", {
    ...options,
    cuisine: targetCuisine,
    include_dishes: browsing && !targetRestaurant ? true : undefined,
    min_rating: targetRating,
  });
  Object.assign(t, { options, priority, restaurants });
}

// Keep the restaurants this cart can use, best first.
export function chooseKitchens(t) {
  const {
    raw,
    cart,
    filters,
    indian,
    query,
    targetRestaurant,
    targetCuisine,
    browsing,
    changing,
    remaining,
    restaurants,
  } = t;
  // Nothing by that name in the cart's kitchen means a separate order.
  const elsewhere =
    !changing &&
    !targetRestaurant &&
    remaining.length > 0 &&
    (query
      ? !sells(cart.restaurant.id, query)
      : !!targetCuisine &&
        !indian &&
        targetCuisine !== cart.restaurant.cuisine.toLowerCase());
  if (elsewhere && !browsing) {
    const wants = splitWants(raw).filter((w) => w.query || w.cuisine);
    if (wants.length) return link(t, wants, cart, filters);
  }
  const local = remaining.length && !elsewhere ? cart.restaurant?.id : null;
  const candidates = restaurants.filter((r) => !local || r.id === local);
  candidates.sort(
    (a, b) =>
      b.best_match.rating - a.best_match.rating ||
      a.best_match.eta_minutes - b.best_match.eta_minutes,
  );
  // A swap stays close to what the diner had. Dessert never replaces a main dish.
  if (changing && !query && !targetCuisine) {
    const near = (r) =>
      Number(r.id === cart.restaurant.id) * 2 +
      Number(r.cuisine === cart.restaurant.cuisine);
    candidates.sort(
      (a, b) =>
        near(b) - near(a) ||
        Number(a.cuisine === "Desserts") - Number(b.cuisine === "Desserts"),
    );
  }
  Object.assign(t, { elsewhere, local, candidates });
}

// Order the best match, or gather dishes to suggest.
export async function orderBest(t) {
  const {
    ctx,
    state,
    call,
    s,
    context,
    personal,
    asked,
    live,
    timing,
    query,
    targetRestaurant,
    browsing,
    changing,
    current,
    count,
    options,
    priority,
    candidates,
  } = t;
  const signals = browsing ? (ctx.memory?.signals() ?? {}) : {};
  const prefs = signals.prefs ?? {};
  if (personal || asked || timing?.automatic) signals.weather = live;
  const meal =
    browsing && !targetRestaurant && !query ? timing?.meal : undefined;
  const rerank =
    browsing &&
    (meal ||
      context.goals.length ||
      priority ||
      personal ||
      signals.favourites?.size ||
      /\bspiciest\b/.test(s) ||
      Object.values(prefs).some(Boolean));
  const pool = [];
  const ordered = [];
  for (const r of candidates) {
    const menu = r.matching_dishes
      ? { dishes: r.matching_dishes }
      : await call("get_menu", {
          ...options,
          query,
          restaurant_id: r.id,
        });
    const matches = menu.dishes.filter(
      (d) =>
        (!query || d.name.toLowerCase().includes(query)) &&
        (!browsing || fitsGoals(d, context)),
    );
    if (browsing && !changing) {
      pool.push(
        ...matches.map((d) => ({ ...d, venue: r.name, cuisine: r.cuisine })),
      );
      if (!rerank && new Set(pool.map((d) => d.name.split(" (")[0])).size >= 3)
        break;
      continue;
    }
    const dish = matches.find((d) => !changing || d.id !== current.id);
    if (!dish) continue;
    // "The cheapest dosa" means the cheapest in the city.
    if (priority && !changing) ordered.push(...matches);
    else return order(dish);
  }
  if (ordered.length) return order(rankSuggestions(ordered, {}, priority)[0]);
  async function order(dish) {
    const cartAfter = await edit(t, {
      dish_id: dish.id,
      quantity: count,
      replace_dish_id: changing ? current.id : undefined,
    });
    delete state.discovery;
    if (changing)
      state.spiceEdit = {
        revision: cartAfter.revision,
        from: current.spice_level,
        to: dish.spice_level,
      };
    return preview(t, cartAfter);
  }
  Object.assign(t, { signals, prefs, meal, rerank, pool });
}
