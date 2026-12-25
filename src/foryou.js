import { search } from "./catalog.js";
import { chatConflict } from "./explore.js";
import { mealAt } from "./meals.js";
import { rankSuggestions } from "./memory.js";
import { conditions } from "./weather.js";

// One plain reason per dish, taken from the signals that ranked it.
export function whyThis(d, { prefs = {}, favourites, past, weather, meal }) {
  const family = d.name.split(" (")[0];
  if (past?.dishes.get(family) >= 2) return "You order this often";
  if (favourites?.has(d.restaurant_id)) return "From a favourite restaurant";
  if (prefs.dish === family) return "One of your saved dishes";
  if (past?.dishes.has(family)) return "You had this recently";
  if (prefs.cuisine && prefs.cuisine === d.cuisine)
    return "You like " + d.cuisine;
  if (conditions[weather?.kind]?.dishes.test(d.name))
    return conditions[weather.kind].why;
  if (meal?.dishes.test(d.name))
    return (
      "Good for " + meal.name.toLowerCase().replace("late-night", "late night")
    );
  if (past?.venues.has(d.restaurant_id)) return "You’ve ordered here before";
  if (d.rating >= 4.5) return "Rated " + d.rating.toFixed(1);
}

// Every row passes the same hard filters as chat before anything is ranked.
export function forYou({ profile, filters = {}, signals, weather, now }) {
  const meal = mealAt(now);
  const rows = search(profile, { include_dishes: true }).flatMap((r) =>
    r.matching_dishes
      .map((d) => ({ ...d, cuisine: r.cuisine, restaurant: r.name }))
      .filter((d) => !chatConflict(d, filters)),
  );
  const context = { ...signals, weather };
  const ranked = rankSuggestions(rows, signals.prefs, undefined, meal, context);
  const picks = [];
  const families = new Set();
  const venues = new Map();
  const cuisines = new Map();
  for (const d of ranked) {
    const family = d.name.split(" (")[0];
    if (
      families.has(family) ||
      (venues.get(d.restaurant_id) ?? 0) >= 2 ||
      (cuisines.get(d.cuisine) ?? 0) >= 2
    )
      continue;
    families.add(family);
    venues.set(d.restaurant_id, (venues.get(d.restaurant_id) ?? 0) + 1);
    cuisines.set(d.cuisine, (cuisines.get(d.cuisine) ?? 0) + 1);
    picks.push({ ...d, why: whyThis(d, { ...context, meal }) });
    if (picks.length === 6) break;
  }
  return { picks, meal: meal.name };
}
