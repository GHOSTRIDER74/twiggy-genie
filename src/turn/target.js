import { chatConflict } from "../explore.js";
import { edit, preview, changeCount } from "./basket.js";
import { swaps, answer, ask, refuse } from "./replies.js";

// Decide which dish, cuisine or restaurant to search for.
export function chooseTarget(t) {
  const {
    choices,
    s,
    literalQuery,
    cuisine,
    rating,
    restaurant,
    relaxing,
    context,
    indian,
    discoveryOnly,
    exploring,
    refining,
    descriptive,
    personal,
    timeBrowse,
    plan,
    suggested,
    inferredCuisine,
  } = t;
  const changingCuisine = !!(indian || cuisine || inferredCuisine);
  let query = context.past
    ? undefined
    : (suggested ??
      literalQuery ??
      (refining && !changingCuisine ? choices.query : undefined));
  if (relaxing) query = context.query;
  if (context.skip.includes(query)) query = undefined;
  const targetRestaurant =
    restaurant ??
    (refining && !changingCuisine ? choices.restaurant : undefined);
  const targetRating = rating ?? (refining ? choices.rating : undefined);
  const targetCuisine =
    cuisine ??
    inferredCuisine ??
    (indian
      ? "indian"
      : refining
        ? choices.cuisine
        : relaxing
          ? context.cuisine
          : undefined);
  const browsing =
    timeBrowse ||
    discoveryOnly ||
    /\bspiciest\b/.test(s) ||
    !!plan ||
    personal ||
    !!refining ||
    exploring ||
    descriptive ||
    (/\b(?:show|list|suggest|recommend|options|menu|browse|what can|what do|find me some|choices|what’s available)\b/.test(
      s,
    ) &&
      !/^order /.test(s));
  Object.assign(t, {
    query,
    targetRestaurant,
    targetRating,
    targetCuisine,
    browsing,
  });
}

// Decide which cart item an edit is about.
export function chooseItem(t) {
  const { cart, s, browsing } = t;
  const changing =
    !browsing &&
    (/\b(?:swap|replace|instead|change .* to|something else)\b/.test(s) ||
      (!!cart.items.length &&
        /\b(?:less spicy|milder|cheaper|less expensive|faster)\b/.test(s)));
  const setting =
    !browsing &&
    /make (?:it|that)|set to|quantity|change to|kar do|double it/.test(s);
  const removing = !browsing && /\b(?:remove|delete|take out)\b/.test(s);
  const selection = cart.items.filter((d) =>
    d.name
      .toLowerCase()
      .split(" (")[0]
      .split(" ")
      .some((w) => w.length > 3 && s.includes(w)),
  );
  const exact = cart.items.filter((d) => s.includes(d.name.toLowerCase()));
  const current =
    exact.length === 1
      ? exact[0]
      : cart.items.length === 1
        ? cart.items[0]
        : selection.length === 1
          ? selection[0]
          : null;
  if (removing && !cart.items.length)
    return ask("Your cart is already empty. What would you like to eat?");
  if ((changing || setting || removing) && !current)
    return ask(
      cart.items.length
        ? "Which item in your cart should I change?"
        : "Which dish would you like me to order?",
    );
  Object.assign(t, { changing, setting, removing, current });
}

// Answer a follow-up to a spice swap.
export function settleSpice(t) {
  const { state, cart, s, current } = t;
  const currentEdit = state.spiceEdit;
  if (currentEdit && currentEdit.revision === cart.revision && current) {
    if (/\bbetween (?:the )?(?:first|1) and (?:the )?(?:second|2)/.test(s)) {
      const { from, to } = currentEdit;
      if (Math.abs(from - to) < 2)
        return ask(
          "Those spice levels are " +
            from +
            "/5 and " +
            to +
            "/5. There’s no whole level between them. Which should I keep?",
        );
      return ask(
        "The middle spice level is " +
          Math.round((from + to) / 2) +
          "/5. Should I look for a replacement at that level?",
      );
    }
    if (/^keep (?:it )?paneer/.test(s) && /paneer/i.test(current.name))
      return answer(
        "details",
        "Your cart still has " +
          current.name +
          " at spice " +
          current.spice_level +
          "/5. Say “review my cart” for a new preview.",
      );
  }
}

// Remove portions, once the rest of the cart fits the limits.
export async function removeItem(t) {
  const { cart, s, filters, changing, removing, current } = t;
  const remaining = cart.items.filter(
    (d) => !((changing || removing) && d.id === current?.id),
  );
  if (remaining.some((d) => chatConflict(d, filters)))
    return answer(
      "refuse",
      "An existing item conflicts with that restriction. " +
        (cart.items.length === 1
          ? "Swap it or clear your cart first."
          : "Please clear your cart first."),
      cart.items.length === 1 && { prompts: swaps },
    );
  // "Remove one vada" from a cart of three leaves two.
  const some = s.match(
    /\b(?:(?:remove|delete|take out) (?:just )?(\d+)|add (\d+) more)\b/,
  );
  if (some && current && s.includes("more"))
    return changeCount(t, current, Number(some[2]));
  if (removing && some) return changeCount(t, current, -Number(some[1]));
  if (removing)
    return preview(
      t,
      await edit(t, { dish_id: current.id, quantity: 0, mode: "set" }),
    );
  Object.assign(t, { remaining });
}

// Set a new quantity, or ask when there is nothing to search for.
export async function setCount(t) {
  const {
    choices,
    cart,
    s,
    filters,
    quantity,
    explicitQuantity,
    cuisine,
    restaurant,
    heatRequested,
    cap,
    refining,
    plan,
    query,
    browsing,
    changing,
    setting,
    current,
  } = t;
  const count =
    refining && !explicitQuantity
      ? choices.quantity
      : setting && /double/.test(s)
        ? current.quantity * 2
        : changing && !explicitQuantity
          ? current.quantity
          : !explicitQuantity && plan?.portions
            ? plan.portions
            : quantity;
  const available =
    cap -
    cart.total +
    (setting || changing ? current.quantity * current.price : 0);
  if (setting && !changing) {
    if (current.price * count > available)
      return refuse(
        "That quantity would exceed your ₹" +
          cap +
          " limit. Your cart hasn’t changed.",
      );
    return preview(
      t,
      await edit(t, { dish_id: current.id, quantity: count, mode: "set" }),
    );
  }
  if (
    !query &&
    !cuisine &&
    !restaurant &&
    !changing &&
    !browsing &&
    !heatRequested &&
    !(filters.max_price != null && /^order (?:me )?something\b/.test(s)) &&
    !/lunch|dinner|breakfast|snack|spicy|spice|no heat|meal|food|dessert|surprise|recommend|something (?:mild|light)|kuch|khana|hungry for|for \d+ people|cheap|fastest|best rated/.test(
      s,
    )
  )
    return answer(
      "clarify",
      "What are you in the mood for — a dish, a cuisine, or a spice level?",
      { lost: true },
    );
  Object.assign(t, { count, available });
}

// Turn “faster” and “milder” into limits for a swap.
export function limitSwap(t) {
  const { raw, s, filters, changing, current, remaining } = t;
  let { query } = t;
  if (changing && /faster/.test(s))
    filters.max_eta = Math.min(
      filters.max_eta ?? Infinity,
      current.eta_minutes - 1,
    );
  if (changing && /less spicy|milder/.test(s)) {
    if (current.spice_level === 0) {
      filters.max_spice = 0;
      delete filters.min_spice;
      return refuse("That dish is already at the mildest spice level.");
    }
    if (!query && !/swap|replace|something else/.test(s))
      query = current.name
        .toLowerCase()
        .match(
          /\b(?:paneer|dosa|biryani|noodles|chicken|rice|dal|idli|chole|vada|paratha)\b/,
        )?.[0];
    filters.max_spice = current.spice_level - 1;
    if (/slightly|a little|one level/.test(raw))
      filters.min_spice = filters.max_spice;
    else delete filters.min_spice;
  }
  if (changing && remaining.some((d) => chatConflict(d, filters)))
    return refuse(
      "The rest of the cart conflicts with that change. Your cart is unchanged.",
    );
  Object.assign(t, { query });
}
