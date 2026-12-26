import { constrain } from "../food-intent.js";
import { mealAt, mealRequest } from "../meals.js";
import { conditions, weatherRequest } from "../weather.js";
import { answer, ask, refuse } from "./replies.js";

// Tighten the last search for “cheaper” or “spicier”.
export function refineList(t) {
  const { choices, cart, s, filters, refined } = t;
  let { cap } = t;
  // Preserve browsing context for refinements. An exploratory question must not mutate the cart.
  const refining = choices && refined;
  if (refining && /cheaper/.test(s)) {
    cap = Math.min(
      cap,
      cart.total +
        Math.min(...choices.items.map((d) => d.price)) * choices.quantity -
        1,
    );
    filters.max_price = cap;
  }
  if (refining && /spicier/.test(s)) {
    const max = Math.max(...choices.items.map((d) => d.spice_level));
    if (max >= 5)
      return refuse(
        "One of the options is already at the highest spice level.",
      );
    filters.min_spice = max + 1;
    delete filters.max_spice;
  }
  Object.assign(t, { cap, refining });
}

// Read cravings, the weather and the time of day.
export async function readMood(t) {
  const { ctx, state, raw, s, literalQuery, cuisine, refined, context } = t;
  const descriptive =
    /crunchy|crepe|crispy|tangy|fluffy|comfort|rainy|fermented|chocolatey|refreshing|cold day|steamed rice cakes|chashni|fritter|khatt[a-e] paani|brittle/.test(
      s,
    );
  const personal =
    /^(?:i(?:'|’)?m|i am) (?:so |very |really |a bit )?(?:hungry|bored|starving|not sure|confused)$|^(?:anything|whatever|you (?:choose|pick|decide)|your choice|i don(?:'|’)?t know|not sure|no idea|surprise me)$|\b(?:suggest something for me|based on (?:my|past)|my (?:favourites?|favorites?|tastes)|what i (?:like|usually order)|you know me|personalized|personalised)\b/.test(
      raw,
    );
  const semantic =
    descriptive ||
    /(?:in the mood for|i fancy|craving|mood hai|something like|reminds me of|made (?:with|of)|stuffed with|filled with|chahiye|hungry for|split between|pair of|couple of|half an hour|quarter of an hour)/.test(
      raw,
    );
  // Rain already steers the comfort goal. Heat and "this weather" need a forecast.
  const asked = weatherRequest(s);
  const live = await ctx.weather?.();
  const kind = asked === "live" ? live?.kind : asked;
  // "Warm and crispy" says more than the weather does.
  const mood = context.goals.every((g) => ["comfort", "refreshing"].includes(g))
    ? conditions[kind]
    : undefined;
  const timing =
    (mood && !literalQuery && !cuisine
      ? { meal: mood, automatic: false }
      : undefined) ??
    mealRequest(s, ctx.now ?? Date.now()) ??
    (personal || asked
      ? { meal: mealAt(ctx.now ?? Date.now()), automatic: true }
      : undefined) ??
    (refined && state.discovery?.meal
      ? mealRequest(state.discovery.meal, ctx.now ?? Date.now())
      : undefined);
  const timeBrowse =
    !!timing &&
    !/\b(?:add|order|remove|swap|replace|delete|change|make it|buy|send|get me|bring|instead)\b/.test(
      s,
    ) &&
    (!!asked ||
      timing.automatic ||
      /^(?:breakfast|lunch|dinner|snacks?|late[ -]night|nashta)\b|\b(?:show|suggest|recommend|ideas|options|what|picks)\b/.test(
        s,
      ));
  Object.assign(t, {
    descriptive,
    personal,
    semantic,
    asked,
    live,
    kind,
    mood,
    timing,
    timeBrowse,
  });
}

// Let a model name a dish for an unfamiliar craving. It can only narrow the search.
export async function askModel(t) {
  const {
    text,
    ctx,
    cart,
    s,
    filters,
    literalQuery,
    cuisine,
    restaurant,
    heatRequested,
    context,
    discoveryOnly,
    refining,
    descriptive,
    personal,
    semantic,
    timeBrowse,
  } = t;
  let { cap } = t;
  const shouldExtract =
    (!timeBrowse || semantic) &&
    (!literalQuery ||
      (descriptive && ["rice", "vada", "chicken"].includes(literalQuery))) &&
    !cuisine &&
    !restaurant &&
    ctx.recommend &&
    !discoveryOnly &&
    cart.items.length === 0 &&
    !refining &&
    !personal &&
    (semantic || !heatRequested) &&
    (semantic ||
      !/something nice|make it|^hi$|hello|surprise me|spicy|\b(?:show|menu|options|under|lunch|dinner|food|breakfast|meal|khana|kuch|mild|light|jain)\b/.test(
        s,
      ));
  const plan = shouldExtract ? await ctx.recommend(text) : undefined;
  if (shouldExtract && !plan)
    return answer(
      "clarify",
      "I couldn't identify a clear match. Which dish or cuisine would you like?",
      { lost: true },
    );
  if (plan) {
    constrain(filters, plan, s);
    if (plan.goals) {
      context.goals = [...new Set([...context.goals, ...plan.goals])];
      context.nutrition ||= context.goals.some((g) =>
        ["protein", "fibre", "lower carb"].includes(g),
      );
    }
    if (plan.occasion && plan.occasion !== "any")
      context.occasion = plan.occasion;
    cap = Math.min(cap, filters.max_price ?? Infinity);
  }
  const suggested =
    plan && plan.dish !== "any" ? plan.dish.toLowerCase() : undefined;
  const inferredCuisine =
    plan && plan.cuisine !== "any" ? plan.cuisine.toLowerCase() : undefined;
  if (
    descriptive &&
    !discoveryOnly &&
    !inferredCuisine &&
    !suggested &&
    !literalQuery &&
    !cuisine &&
    !restaurant
  )
    return ask(
      "I couldn't identify that dish. Can you give me its name or cuisine?",
    );
  Object.assign(t, { cap, plan, suggested, inferredCuisine });
}
