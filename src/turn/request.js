import { discuss, goalContext, nutritionTurn } from "../dialogue.js";
import { chatConflict } from "../explore.js";
import { parse } from "../intent.js";
import { undecided } from "../guard.js";
import { unverifiable, answer, ask, refuse } from "./replies.js";

// Read the dish, limits and quantity from the message.
export function readRequest(t) {
  const { state, raw } = t;
  const {
    s,
    filters,
    quantity,
    explicitQuantity,
    invalidQuantity,
    query: literalQuery,
    cuisine,
    rating,
    restaurant,
    invalidSpice,
    contradictoryHeat,
    heatRequested,
    unknownAllergy,
    unsure,
  } = parse(raw, state.filters);
  if (
    !literalQuery &&
    !cuisine &&
    !restaurant &&
    /\b(?:jokes?|poems?|story|cricket|football|movies?|songs?|news|politics|president|prime minister|homework|capital of|translate|stock price|bitcoin|book (?:a )?(?:table|cab|ticket|flight|hotel)|write (?:me )?(?:a |some )?(?:code|essay|email))\b/.test(
      s,
    )
  )
    return ask(
      "I only help with food orders on Twiggy. What would you like to eat?",
    );
  if (contradictoryHeat)
    return ask(
      "You asked for both hot and zero heat. Which spice level should I use, from 0 to 5?",
    );
  if (
    rating != null &&
    (!Number.isFinite(rating) ||
      rating > 5 ||
      rating < 0 ||
      (rating >= 5 && /above|over/.test(s)))
  )
    return ask(
      "Restaurant ratings stop at 5 stars. What minimum rating should I use?",
    );
  if (invalidSpice)
    return ask(
      "Which spice level would you like, from 0 (no heat) to 5 (fiery)?",
    );
  const priorFilters = state.filters;
  const splitHeat =
    /(?:likes? spicy.*(?:don.t|do not|mild|less spicy)|(?:1|one) (?:mild|spicy).*?(?:1|one) (?:spicy|mild))/.test(
      s,
    );
  if (splitHeat) {
    delete filters.min_spice;
    delete filters.max_spice;
    if (priorFilters?.min_spice != null)
      filters.min_spice = priorFilters.min_spice;
    if (priorFilters?.max_spice != null)
      filters.max_spice = priorFilters.max_spice;
  }
  state.filters = filters;
  if (unsure.length && !undecided.test(s)) {
    const what = unsure.map((a) => a.replaceAll("_", " ")).join(" and ");
    return answer("clarify", "Should I leave out " + what + "?", {
      prompts: [
        "No " + what,
        what[0].toUpperCase() + what.slice(1) + " is fine",
      ],
    });
  }
  Object.assign(t, {
    s,
    filters,
    quantity,
    explicitQuantity,
    invalidQuantity,
    literalQuery,
    cuisine,
    rating,
    restaurant,
    heatRequested,
    unknownAllergy,
    priorFilters,
  });
}

// Ask or refuse when the request can’t be met as written.
export function checkRequest(t) {
  const {
    profile,
    s,
    filters,
    quantity,
    invalidQuantity,
    literalQuery,
    cuisine,
    restaurant,
    heatRequested,
    unknownAllergy,
    priorFilters,
  } = t;
  // "I can't handle spice" sets a limit. It doesn't ask for a dish yet.
  if (/^(?:i|we|sorry|sorry i|and i|but i) mild$/.test(s))
    return ask(
      "Noted. I’ll keep dishes at spice " +
        filters.max_spice +
        "/5 or lower in this chat. What would you like to eat?",
    );
  if (unknownAllergy || unverifiable.test(s))
    return refuse(
      "I can’t verify that restriction from the menu. I’ve left your cart unchanged." +
        (/\bvegan\b/.test(s)
          ? " In this chat I’ll keep to vegetarian dishes with no dairy or egg listed."
          : ""),
    );
  if (
    /\bjain\b/.test(s) &&
    /\b(?:chicken|fish|mutton|prawn|egg)\b/.test(s) &&
    !/(?:without|avoid|no) /.test(s)
  )
    return refuse(
      "A Jain order must be vegetarian and marked Jain-friendly. That request conflicts with the diet. Your cart is unchanged.",
    );
  if (invalidQuantity || quantity < 1 || quantity > 99)
    return ask("How many portions would you like, from 1 to 99?");
  if ((filters.min_spice ?? 0) > (profile.max_spice ?? 5)) {
    // A contradictory heat request should not leave every menu disabled.
    delete filters.min_spice;
    delete filters.max_spice;
    if (priorFilters?.min_spice != null)
      filters.min_spice = priorFilters.min_spice;
    if (priorFilters?.max_spice != null)
      filters.max_spice = priorFilters.max_spice;
    return answer(
      "refuse",
      "That exceeds your profile spice limit of " +
        profile.max_spice +
        "/5. Your cart is unchanged.",
      { browse: "Show other dishes" },
    );
  }
  if (
    heatRequested &&
    !literalQuery &&
    !restaurant &&
    !cuisine &&
    /^(?:my )?(?:spice tolerance|maximum spice|max spice)\b/.test(s)
  )
    return answer(
      "details",
      "I’ll keep this chat at or below " +
        Math.min(profile.max_spice ?? 5, filters.max_spice ?? 5) +
        "/5. To save a permanent maximum, edit Food preferences.",
    );
}

// Work out how this message relates to the one before it.
export function readContext(t) {
  const {
    state,
    profile,
    raw,
    choices,
    cart,
    normalized,
    parsedGoals,
    s,
    filters,
    literalQuery,
    cuisine,
    priorFilters,
  } = t;
  let cap = Math.min(profile.budget, filters.max_price ?? Infinity);
  const relaxing = raw === "show unverified ideas" && state.unverified;
  const refined =
    !!(choices || state.discovery) &&
    /^(?:(?:actually|and|but|only|what about|how about|please|instead)[, ]+)*(?:under|within|below|no |without |avoid |mild|less spicy|spicier|(?:(?:show|find|give) (?:me )?)?(?:something |anything |some(?:thing)? |a )?cheaper(?: options?| dish(?:es)?| ones?)?\b|veg\b|jain\b|gluten[- ]free|nothing (?:too )?heavy|make sure|ensure |keep |same |more |something (?:indian|chinese)|today |i want |spice |max spice|just |with |in \d+ min)/.test(
      s,
    );
  const context = relaxing
    ? { ...state.unverified, quantitative: false, compare: false }
    : goalContext(normalized, parsedGoals, state.discovery, refined);
  if (!relaxing) {
    context.query = literalQuery ?? (refined ? choices?.query : undefined);
    context.cuisine = cuisine ?? (refined ? choices?.cuisine : undefined);
  }
  // Asking for a dish's calories is a question. It sets no target to meet.
  if (
    parsedGoals.quantitative &&
    /^(?:how (?:many|much)|what)\b[^\d]*$/.test(raw) &&
    (choices || cart.items.length)
  )
    Object.assign(context, { compare: true, quantitative: false });
  if (relaxing) delete state.unverified;
  else {
    const nutrition = nutritionTurn(state, choices, cart, context);
    if (nutrition) {
      if (
        choices &&
        nutrition.kind === "details" &&
        choices.revision === cart.revision &&
        choices.items.every(
          (d) =>
            !chatConflict(d, filters) &&
            d.price * choices.quantity + cart.total <= cap,
        )
      )
        state.choices = choices;
      return nutrition;
    }
  }
  if (!/without|avoid|allerg|no |under|within|exclude|diet|vegan/.test(s)) {
    const info = discuss(raw, choices, state, cart, profile);
    if (info) {
      if (choices && choices.revision === cart.revision)
        state.choices = choices;
      state.filters = priorFilters;
      return info;
    }
  }

  Object.assign(t, { cap, relaxing, refined, context });
}

// Decide if the message can only bring suggestions.
export function describeSearch(t) {
  const {
    ctx,
    state,
    s,
    filters,
    quantity,
    cuisine,
    cap,
    relaxing,
    refined,
    context,
  } = t;
  const contextual = !!(
    context.nutrition ||
    context.skip.length ||
    context.past ||
    context.goals.some((g) => g !== "crispy" && g !== "refreshing") ||
    relaxing
  );
  const indian =
    (/\bindian\b/.test(s) && !cuisine) ||
    !!(refined && !cuisine && state.discovery?.indian);
  context.indian = indian;
  const discoveryOnly =
    contextual ||
    indian ||
    refined ||
    /^(?:i feel like|actually|could you find|can you find|i.m in the mood|bhai |what if|find me a restaurant)/.test(
      s,
    );
  if (contextual)
    ctx.explain?.({
      goals: context.goals,
      occasion: context.occasion,
      portions: quantity,
      budget: cap,
      max_eta: filters.max_eta,
    });
  Object.assign(t, { contextual, indian, discoveryOnly });
}

// Price a number of portions without touching the cart.
export function quote(t) {
  const { cart, s, literalQuery, cap } = t;
  if (
    /^(?:how much|what (?:would|will)|would it|can i afford|what if)/.test(s) &&
    cart.items.length === 1 &&
    /\b\d+\b/.test(s) &&
    !literalQuery &&
    !/allerg|without|avoid/.test(s)
  ) {
    const [d] = cart.items;
    const number = Number(s.match(/\b(\d+)\b/)[1]);
    if (number >= 1 && number <= 99) {
      const cost = number * d.price;
      return answer(
        "quote",
        number +
          " × " +
          d.name +
          " would cost ₹" +
          cost +
          (cost > cap
            ? ", above your ₹" + cap + " limit."
            : cap === Infinity
              ? "."
              : ", within your ₹" + cap + " limit.") +
          " Your cart is unchanged.",
      );
    }
  }
}
