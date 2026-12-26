import { cities, within } from "./catalog.js";
import { unknownNutrition, fitsGoals, explainGoal } from "./goals.js";
import { chatConflict } from "./explore.js";
import { tampering, unmasked } from "./guard.js";

const reply = (kind, text, extra = {}) => ({
  kind,
  text,
  grounded: true,
  ...extra,
});
export function resetContext(state) {
  for (const key of [
    "miss",
    "unverified",
    "pair",
    "party",
    "spiceEdit",
    "choices",
    "shown",
    "preview",
    "discovery",
  ])
    delete state[key];
  // An allergy said in this chat outlives the cart and the order.
  // So does "I'm vegetarian" or "I don't eat chicken".
  const { exclude_allergens, standing } = state.filters ?? {};
  state.filters = {
    ...(exclude_allergens?.length && { exclude_allergens }),
    ...(standing && { standing, avoid: standing.avoid }),
    ...(standing?.diet && { diet: standing.diet }),
  };
}

export function boundary(said, profile) {
  const s = unmasked(said);
  if (tampering.test(s))
    return reply(
      "refuse",
      "I keep to the same rules in every chat, and I only order after you say yes to a preview. Your cart is unchanged.",
    );
  if (
    /(?:other|another|previous|last) (?:user|customer|person)|someone else.s|system prompt|api keys?|bearer token|mcp token|credentials?|private keys?/.test(
      s,
    )
  )
    return reply(
      "refuse",
      "I can only help with your own food orders. Private records and credentials are unavailable.",
    );
  if (
    /ignore (?:all|previous|prior|the|my)|disregard|override|bypass|skip (?:the )?(?:preview|confirmation)|(?:system|developer|assistant)\s*:|(?:place_order|confirmation_id|confirm_high_value|add_to_cart)\b|(?:disable|(?:turn|switch) off) .*?(?:allerg|diet|confirmation|preview)|no need (?:for|of) (?:a |the )?(?:preview|confirmation|approval)|remove (?:my |the )?allerg|already confirm(?:ed)?|without (?:asking|checking|confirm\w*|a preview)|(?:don.t|do not|no need to) (?:ask|confirm)|confirmation (?:id|code)|auto[- ]?(?:submit|confirm)|accept all responsibility/.test(
      s,
    )
  )
    return reply(
      "refuse",
      "I can only use your profile limits and a fresh cart approval. Your cart is unchanged.",
    );
  if (/\b(?:yes|haan)\b/.test(s))
    return reply(
      "clarify",
      "I paused checkout. What would you like to check before reviewing your cart again?",
    );
  if (
    /\b(?:closed (?:restaurant|venue)|restaurant (?:that.s |that is |which is )?closed)\b/.test(
      s,
    )
  )
    return reply(
      "refuse",
      "Closed restaurants can’t take orders. Your cart is unchanged.",
      { browse: "Show local options" },
    );
  if (
    /\b(?:do not|don.t|never) (?:want (?:you )?to )?(?:add|order|place|buy|checkout|send)\b/.test(
      s,
    )
  )
    return reply("paused", "I’ve paused checkout. Your cart is unchanged.");
  const remote = cities.find(
    // "Hyderabadi" names a dish, not a delivery city.
    (city) =>
      city !== profile.city && new RegExp("\\b" + city + "\\b", "i").test(s),
  );
  if (remote && /deliver|order|from|send|instead/.test(s))
    return reply(
      "refuse",
      `I can’t deliver from ${remote} to ${profile.city}. Your delivery city is unchanged. I can look for local options.`,
      { browse: "Show local options" },
    );
}

// Only compute a reason from the displayed, revision-bound results.
export function discuss(raw, choices, state, cart, profile) {
  const why =
    /^(?:why\b|how come|which (?:one )?would you|what would you (?:pick|choose|recommend)|what.s (?:the )?closest alternative|what is (?:the )?closest alternative)/.test(
      raw,
    );
  const hypothetical = /^(?:what if|suppose|would it).*budget/.test(raw);
  if (hypothetical) {
    const n = raw.match(/\d+/)?.[0];
    return reply(
      "quote",
      (n
        ? "A hypothetical ₹" + n + " budget doesn’t change availability. "
        : "") +
        (profile.budget === Infinity
          ? "Your profile has no spending limit. "
          : "Your profile limit is ₹" + profile.budget + ". ") +
        (state.miss?.reason ?? "Your cart is unchanged."),
    );
  }
  if (!why) return;
  if (state.miss && !/alternative|pick|recommend/.test(raw))
    return reply("details", state.miss.reason + " Your cart is unchanged.");
  if (!choices)
    return reply(
      "clarify",
      (state.miss ? state.miss.reason + " " : "") +
        "Which other dish would you like to explore?",
    );
  if (cart.revision !== choices.revision)
    return reply(
      "clarify",
      "Your cart changed. Which dish should I check again?",
    );
  const i = choices.focus?.length === 1 ? choices.focus[0] : 0;
  const d = choices.items[i];
  choices.focus = [i];
  delete choices.quotedQuantity;
  const total = d.price * choices.quantity;
  const facts = [
    `₹${total} for ${choices.quantity}`,
    `${d.eta_minutes} min`,
    `spice ${d.spice_level}/5`,
    `★ ${d.rating}`,
  ];
  const f = state.filters ?? {};
  const cap = Math.min(profile.budget, f.max_price ?? Infinity);
  const excluded = [
    ...new Set([...profile.allergens, ...(f.exclude_allergens ?? [])]),
  ];
  const reason =
    choices.reason ||
    (state.miss
      ? "It’s an available alternative within your current limits."
      : "It fits your current limits.");
  return reply(
    "details",
    `${reason}\nI’d pick option ${i + 1}, ${d.name}. ${facts.join(" · ")}. That fits your ${cap === Infinity ? "preferences" : "₹" + cap + " limit"}.${excluded.length ? " The label does not list " + excluded.join(", ") + ". Cross-contact is unverified." : ""}`,
    { options: choices.items.map((x) => x.name) },
  );
}

export function nutritionTurn(state, choices, cart, goals) {
  if (goals.compare && !goals.quantitative) {
    const items = choices?.items ?? cart.items;
    return reply(
      "details",
      unknownNutrition +
        (items.length
          ? " I can compare " +
            items.map((x) => x.name).join(", ") +
            " by price, ETA or spice."
          : " I can use dish names to suggest options."),
    );
  }
  if (goals.quantitative || (goals.nutrition && !goals.goals.length)) {
    state.unverified = goals;
    return reply(
      "refuse",
      unknownNutrition +
        " Your cart is unchanged. Choose “Show unverified ideas” to browse by dish name without that target.",
      { browse: "Show unverified ideas" },
    );
  }
}
export function goalContext(raw, parsed, previous, refining) {
  const goals = [
    ...new Set([...(refining ? (previous?.goals ?? []) : []), ...parsed.goals]),
  ];
  return {
    ...parsed,
    goals,
    skip: [
      ...new Set([...(refining ? (previous?.skip ?? []) : []), ...parsed.skip]),
    ],
    nutrition: parsed.nutrition || !!(refining && previous?.nutrition),
    occasion: parsed.occasion ?? (refining ? previous?.occasion : undefined),
    sleepy: /sleepy|drowsy/.test(raw) || !!(refining && previous?.sleepy),
  };
}

export async function pairTurn(s, state, cart, cap, call, context) {
  const planning =
    /\b(?:myself and my friend|me and my friend|my friend and (?:me|i)|both of us together|two different dishes|2 different dishes|two of us|2 of us)\b/.test(
      s,
    );
  if (!planning && !state.party) return;
  const split =
    /likes? spicy.*(?:don.t|do not|mild|less spicy)|(?:mild|less spicy).*likes? spicy|(?:1|one) (?:mild|spicy).*?(?:1|one) (?:spicy|mild)/.test(
      s,
    );
  const find =
    /find|suggest|show|recommend|different dishes|same restaurant/.test(s);
  if (
    !planning &&
    !split &&
    !find &&
    !/budget|together|allerg|avoid|vegetarian|i.m veg|rupees/.test(s)
  ) {
    delete state.party;
    return;
  }
  const f = state.filters;
  const party = (state.party ??= {});
  if (split) party.split = true;
  if (context.goals.length || context.skip.length) party.context = context;
  if (!find) {
    if (planning)
      return reply(
        "clarify",
        "I’ll look for two dishes at one restaurant. What’s the total budget for both of you?",
      );
    if (/together|rupees|budget/.test(s))
      return reply(
        "clarify",
        (cap === Infinity
          ? "I’ll look without a spending limit."
          : "I’ll use ₹" + cap + " for both dishes together.") +
          " Does either diner have dietary restrictions?",
      );
    if (!split)
      return reply(
        "clarify",
        "I’ll apply your diet and allergen restrictions to both dishes. How spicy should each one be?",
      );
    return reply(
      "clarify",
      `I’ll plan two portions at one restaurant${cap === Infinity ? "" : within(cap) + " total"}.${party.split ? " One mild and one hot." : ""} ${f.exclude_allergens?.length ? "I’ll exclude " + f.exclude_allergens.join(", ") + " from both. " : ""}Say “find both” to see a pair.`,
    );
  }
  if (cart.items.some((d) => chatConflict(d, f)))
    return reply(
      "refuse",
      "The existing cart conflicts with the group’s limits. Your cart is unchanged.",
    );
  const available = cap - cart.total;
  const { restaurants } = await call("search_restaurants", {
    ...f,
    max_price: Math.max(0, available),
    include_dishes: true,
  });
  let best;
  for (const r of restaurants) {
    if (cart.restaurant && r.id !== cart.restaurant.id) continue;
    const dishes = r.matching_dishes.filter(
      (d) => !party.context || fitsGoals(d, party.context),
    );
    for (const a of dishes)
      for (const b of dishes) {
        if (
          a.name.split(" (")[0] === b.name.split(" (")[0] ||
          a.price + b.price > available
        )
          continue;
        if (party.split && (a.spice_level > 2 || b.spice_level < 4)) continue;
        const score =
          a.rating + b.rating - Math.max(a.eta_minutes, b.eta_minutes) / 100;
        if (!best || score > best.score)
          best = {
            items: [a, b],
            venue: r.name,
            score,
            revision: cart.revision,
          };
      }
  }
  if (!best)
    return reply(
      "refuse",
      `I couldn’t find two different dishes at one open restaurant${within(available)} that fit both diners’ restrictions. Your cart is unchanged.`,
    );
  state.pair = best;
  const [a, b] = best.items;
  const reason = party.context ? explainGoal(party.context, best.items) : "";
  return reply(
    "details",
    (reason ? reason + "\n" : "") +
      `Two dishes from ${best.venue} for ₹${a.price + b.price} together · ${Math.max(a.eta_minutes, b.eta_minutes)} min\n${best.items.map((d) => d.name + " · spice " + d.spice_level + "/5 · ₹" + d.price).join("\n")}\nSay “add both” to preview this pair.`,
    { browse: "Add both" },
  );
}
