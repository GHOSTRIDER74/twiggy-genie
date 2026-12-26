import { matchScore, explainGoal, unknownNutrition } from "../goals.js";
import { diagnose, proposeAlternative } from "../availability.js";
import { rankSuggestions } from "../memory.js";
import { within } from "../catalog.js";
import { whyThis } from "../foryou.js";
import { answer, refuse } from "./replies.js";

// Rank the gathered dishes and pick up to three.
export function rank(t) {
  const {
    ctx,
    s,
    context,
    personal,
    kind,
    mood,
    timing,
    priority,
    signals,
    prefs,
    meal,
    rerank,
    pool,
  } = t;
  // A named meal narrows the eligible pool when possible. An implicit meal
  // only breaks ties after explicit priorities and saved preferences.
  const matchesMeal = meal ? pool.filter((d) => meal.dishes.test(d.name)) : [];
  const ranked = matchesMeal.length && !timing.automatic ? matchesMeal : pool;
  if (meal && !timing.automatic) context.meal = meal.name.toLowerCase();
  if (rerank) {
    rankSuggestions(ranked, prefs, priority, meal, signals);
    if (context.goals.length && !priority)
      ranked.sort((a, b) => matchScore(b, context) - matchScore(a, context));
  }
  if (/\bspiciest\b/.test(s))
    ranked.sort((a, b) => b.spice_level - a.spice_level);
  const suggestions = [];
  const seen = new Set(ctx.seen);
  for (const d of ranked) {
    const family = d.name.split(" (")[0];
    if (seen.has(family)) continue;
    seen.add(family);
    const why =
      (personal || meal) && !priority
        ? whyThis(d, {
            ...signals,
            ...(mood ? { weather: { kind } } : { meal }),
          })
        : undefined;
    suggestions.push(why ? { ...d, why } : d);
    if (suggestions.length === 3) break;
  }
  Object.assign(t, { suggestions, seen });
}

// Show the picks as a numbered list, with the reason.
export function suggest(t) {
  const {
    text,
    state,
    profile,
    cart,
    refined,
    context,
    contextual,
    personal,
    asked,
    live,
    kind,
    timing,
    query,
    targetRestaurant,
    targetRating,
    targetCuisine,
    count,
    priority,
    elsewhere,
    prefs,
    meal,
    suggestions,
    seen,
  } = t;
  if (suggestions.length) {
    state.discovery = context;
    const rationale = explainGoal(context, suggestions);
    const preferences = Object.values(prefs).filter(Boolean);
    const reason = [
      rationale,
      live &&
      (asked
        ? asked === "live" || kind === live.kind
        : timing?.automatic && meal)
        ? `It’s ${live.temp}°C with ${live.sky} in ${profile.city}.`
        : asked === "live" && !live
          ? "I can’t check the weather right now, so these fit the time of day."
          : "",
      elsewhere
        ? "These come from another restaurant, so they’ll be a separate order."
        : "",
      meal && suggestions.some((d) => meal.dishes.test(d.name))
        ? timing.automatic
          ? meal.name + " picks for now (IST)."
          : meal.name + " ideas."
        : meal && !timing.automatic
          ? "No " +
            meal.name.toLowerCase() +
            " matches within your limits. Here are other eligible dishes."
          : "",
      preferences.length
        ? "I ranked matches using your saved tastes (" +
          preferences.join(", ") +
          ")."
        : "",
      priority ? "Sorted by " + priority + "." : "",
    ]
      .filter(Boolean)
      .join("\n");
    state.choices = {
      request: text,
      seen: [...seen],
      reason,
      revision: cart.revision,
      items: suggestions,
      query,
      cuisine: targetCuisine,
      rating: targetRating,
      restaurant: targetRestaurant,
      quantity: count,
    };
    const lines = suggestions.map(
      (d, i) =>
        i +
        1 +
        ". " +
        d.name +
        " · " +
        d.venue +
        " · ₹" +
        d.price * count +
        " · " +
        d.eta_minutes +
        " min",
    );
    return answer(
      "options",
      (reason ? reason + "\n" : "") +
        lines.join("\n") +
        "\nWhich option would you like?",
      {
        cardLead: reason || "Which dish would you like?",
        grounded: !!(
          contextual ||
          context.nutrition ||
          refined ||
          (meal && !personal)
        ),
        options: suggestions.map((d) => d.name),
      },
    );
  }
}

// Say why nothing fits, and offer the closest alternative.
export async function explainMiss(t) {
  const {
    ctx,
    state,
    call,
    profile,
    cart,
    cap,
    context,
    contextual,
    query,
    targetRestaurant,
    targetRating,
    targetCuisine,
    changing,
    count,
    available,
    options,
    priority,
    local,
  } = t;
  const explanation = contextual
    ? (context.nutrition ? unknownNutrition + " " : "") +
      "I couldn’t find a matching dish name within your limits in " +
      profile.city +
      "."
    : diagnose({
        profile,
        query,
        cuisine: targetCuisine,
        restaurant: targetRestaurant,
        local,
        rating: targetRating,
        filters: options,
        count,
        available,
        cap,
      });
  state.miss = { reason: explanation };
  if (contextual)
    return refuse(
      explanation +
        " Your cart is unchanged. Would you like to try another dish?",
    );
  const browse =
    count > 1 ? "Show options for " + count + " people" : "Show other dishes";
  if (!changing && (query || targetCuisine || targetRestaurant)) {
    const alternative = await proposeAlternative({
      call,
      state,
      cart,
      options: { ...options },
      targetRating,
      local,
      targetCuisine,
      query,
      available,
      count,
      priority,
      preferences: ctx.memory?.preferences() ?? {},
      explanation,
    });
    if (alternative) return alternative;
    return answer(
      "refuse",
      explanation +
        " Your cart is unchanged. Say “" +
        browse +
        "” to search" +
        within(cap) +
        ".",
      { browse },
    );
  }
  return refuse(
    explanation +
      " Your cart is unchanged. Which constraint would you like to revisit?",
  );
}
