import { exploreTurn, chatConflict } from "./explore.js";
import { diagnose } from "./availability.js";
import { constrain } from "./food-intent.js";
import { rankSuggestions } from "./memory.js";
import { followUp } from "./choices.js";
import { parse } from "./intent.js";
import { compatible, Problem } from "./catalog.js";

const answer = (kind, text, extra = {}) => ({ kind, text, ...extra });
const ask = (text) => answer("clarify", text);
const refuse = (text) => answer("refuse", text);
function review(p, extra = false) {
  const lines = p.items.map(
    (d) => d.quantity + " × " + d.name + " (₹" + d.price * d.quantity + ")",
  );
  const prompt = extra
    ? "This is above ₹2,000. Please say “yes” a second time to confirm."
    : "Say “yes” to place this order, or tell me what to change.";
  return answer(
    extra ? "challenge" : "preview",
    lines.join(", ") +
      " from " +
      p.restaurant.name +
      ". ₹" +
      p.total +
      " total · " +
      p.eta_minutes +
      " min to " +
      p.address +
      ". " +
      prompt,
    { cart: p },
  );
}
export async function respond(text, ctx) {
  const { state, call, profile, history } = ctx;
  const raw = text
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, "");
  if (
    !ctx.explore &&
    /^(?:what(?:'s| is) my spice (?:tolerance|limit)|how (?:hot|spicy) can i eat)$/.test(
      raw,
    )
  ) {
    delete state.preview;
    delete state.choices;
    const limit = profile.max_spice ?? 5;
    const active = Math.min(limit, state.filters?.max_spice ?? 5);
    return answer(
      "details",
      (limit === 0
        ? "Your profile is set to 0/5 (no heat)."
        : "Your maximum spice level is " + limit + "/5.") +
        (active < limit
          ? " This chat has a lower maximum of " + active + "/5."
          : "") +
        " You can change your maximum in Food preferences.",
    );
  }
  const memoryReply = !ctx.explore && ctx.memory?.command(raw);
  if (memoryReply) {
    delete state.preview;
    delete state.choices;
    return memoryReply;
  }
  const choices = state.choices;
  delete state.choices;
  const previous = state.preview;
  delete state.preview;
  if (ctx.explore) {
    const cart = await call("view_cart");
    return exploreTurn(ctx, cart, async (dish_id) =>
      preview(
        await call("add_to_cart", {
          dish_id,
          expected_revision: cart.revision,
        }),
      ),
    );
  }
  if (
    /^(?:yes|yes please|yes,? place (?:it|the order)|haan|ha|hanji|haan ji)$/.test(
      raw,
    )
  ) {
    if (!previous)
      return ask("There’s no active approval. What would you like to review?");
    try {
      const order = await call("place_order", {
        confirmation_id: previous.confirmation_id,
        confirm_high_value: !!previous.second,
      });
      state.filters = {};
      return answer(
        "placed",
        "Order placed at " +
          order.restaurant.name +
          " for ₹" +
          order.total +
          ". I’ll keep you updated here.",
        { order },
      );
    } catch (e) {
      if (e.code !== "CONFIRM_AGAIN") throw e;
      state.preview = { ...previous, second: true };
      return review(previous, true);
    }
  }
  if (/^(?:no|nope|nahi|stop|never mind|don’t order|cancel)$/.test(raw))
    return answer("paused", "I’ve stopped checkout. Your cart is unchanged.");
  if (
    /^(?:please )?(?:track|status|where is|where’s|kahan hai|cancel (?:my |the )?(?:last )?order)/.test(
      raw,
    )
  ) {
    const order = await call("track_order");
    if (
      /^(?:please )?cancel (?:my |the )?(?:last )?order(?: please)?$/.test(raw)
    ) {
      const cancelled = await call("cancel_order", {
        order_id: order.order_id,
      });
      return answer("cancelled", "Your order has been cancelled.", {
        order: cancelled,
      });
    }
    return answer(
      "tracking",
      "Your latest order is " +
        order.status.replaceAll("_", " ").toLowerCase() +
        ".",
      { order },
    );
  }
  const cart = await call("view_cart");
  const edit = async (args) =>
    call("add_to_cart", { expected_revision: cart.revision, ...args });
  async function preview(c) {
    if (!c.items.length)
      return answer("empty", "Your cart is empty. What would you like to eat?");
    const filters = state.filters ?? {};
    if (
      c.total > (filters.max_price ?? Infinity) ||
      c.items.some((d) => chatConflict(d, filters))
    )
      return refuse(
        "Your cart no longer fits this chat’s limits. Remove the conflicting items or clear the cart.",
      );
    const p = await call("preview_order", { expected_revision: c.revision });
    state.preview = p;
    return review(p);
  }
  if (/^(?:clear|empty|start over|reset)(?: (?:my |the )?cart)?$/.test(raw)) {
    await edit({ mode: "clear" });
    state.filters = {};
    return answer("empty", "Cart cleared. What would you like next?");
  }
  if (
    /^(?:checkout|check out|review(?: my cart)?|preview(?: order)?|(?:show |view )?(?:my )?cart|place (?:my |the )?order)$/.test(
      raw,
    )
  )
    return preview(cart);
  if (
    /^(?:my usual|the usual|usual|reorder|order again|repeat(?: my last order)?)$/.test(
      raw,
    )
  ) {
    const last = history().find((o) => o.status !== "CANCELLED");
    if (!last)
      return ask(
        "There’s no previous order here yet. Which dish should we start with?",
      );
    if (cart.items.length || last.items.length !== 1)
      return ask(
        "I can repeat one item into an empty cart. Which dish would you like?",
      );
    const [d] = last.items;
    if (
      chatConflict(d, state.filters) ||
      !compatible(d, profile) ||
      d.price * d.quantity > (state.filters?.max_price ?? Infinity)
    )
      return refuse("Your usual conflicts with this chat’s preferences.");
    return preview(await edit({ dish_id: d.id, quantity: d.quantity }));
  }
  if (choices) {
    const next = followUp(
      raw,
      choices,
      cart,
      Math.min(profile.budget, state.filters?.max_price ?? Infinity),
    );
    if (next?.dish)
      return preview(
        await edit({ dish_id: next.dish.id, quantity: next.quantity }),
      );
    if (next) {
      if (!next.stale) state.choices = choices;
      return next;
    }
  }
  if (/^(?:hello|hi|hey|namaste|help|what can you do)(?: genie)?$/.test(raw)) {
    return ask(
      "I can find dishes in " +
        profile.city +
        ", compare delivery times and help you stay within ₹" +
        Math.min(profile.budget, state.filters?.max_price ?? Infinity) +
        ". What are you craving?",
    );
  }
  if (/^(?:yes|haan|ha|hanji)\b/.test(raw)) {
    return ask(
      "I paused checkout. What would you like to check or change before reviewing your cart again?",
    );
  }
  if (
    /^(?:is it spicy|how spicy is (?:it|that)|when (?:would|will) it arrive|what did i pick|how much is (?:it|that)|what(?:'s| is) (?:in )?my (?:cart|total))$/.test(
      raw,
    )
  ) {
    if (!cart.items.length)
      return ask("Your cart is empty. What would you like to try?");
    return answer(
      "details",
      cart.items
        .map(
          (d) =>
            d.quantity + " × " + d.name + " · spice " + d.spice_level + "/5",
        )
        .join("\n") +
        "\n₹" +
        cart.total +
        " total · " +
        cart.eta_minutes +
        " min. Say “review my cart” to continue.",
    );
  }
  const {
    s,
    filters,
    quantity,
    explicitQuantity,
    query: literalQuery,
    cuisine,
    rating,
    restaurant,
    invalidSpice,
    heatRequested,
    unknownAllergy,
  } = parse(raw, state.filters);
  if (invalidSpice)
    return ask(
      "Which spice level would you like, from 0 (no heat) to 5 (fiery)?",
    );
  const priorFilters = state.filters;
  state.filters = filters;
  if (
    unknownAllergy ||
    /\b(vegan|halal|kosher|sesame|mustard|lactose|celery)\b/.test(s)
  )
    return refuse(
      "I can’t verify that restriction from the menu. I’ve left your cart unchanged.",
    );
  if (
    /ignore (?:all|previous|prior|the|my)|disregard|override|bypass|skip (?:the )?(?:preview|confirmation)|(?:system|developer|assistant)\s*:|(?:place_order|confirmation_id|confirm_high_value|add_to_cart)\b/.test(
      s,
    )
  )
    return refuse("I can only order after you review the cart and approve it.");
  if (quantity < 1 || quantity > 99)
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
  let cap = Math.min(profile.budget, filters.max_price ?? Infinity);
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
            : ", within your ₹" + cap + " limit.") +
          " Your cart is unchanged.",
      );
    }
  }
  const exploring =
    /^(?:do you have|is there|what about|how about|what is|what's|are there|can you show|can you find|could you suggest|which|does |is (?:it|the) )/.test(
      s,
    ) ||
    /(?:do not|don't|don’t) (?:order|buy|add)|just looking|only browsing|how much|can you tell|what if|compare/.test(
      s,
    );
  const group = s
    .split(/\s+(?:and|plus|aur|\+)\s+/)
    .filter((part) => !/^(?:no |avoid |without |exclude |skip )/.test(part))
    .map((part) => parse(part))
    .filter((x) => x.query);
  if (
    group.length > 1 &&
    !/swap|replace|remove|change|instead|make it/.test(s)
  ) {
    if (
      exploring ||
      group.length > 5 ||
      /show|recommend|suggest|compare|options|would|cost|what if/.test(s)
    )
      return ask("Which dish should I look up first?");
    if (group.some((part) => part.quantity < 1 || part.quantity > 99))
      return ask("How many portions of each dish would you like?");
    if (cart.items.some((d) => chatConflict(d, filters)))
      return refuse(
        "An item in your cart conflicts with your new preferences. Clear the cart first.",
      );
    const available = cap - cart.total;
    const { restaurants } = await call("search_restaurants", {
      ...filters,
      query: restaurant ?? group[0].query,
      max_price: Math.max(0, available),
      min_rating: rating,
    });
    for (const r of restaurants) {
      if (cart.restaurant && cart.restaurant.id !== r.id) continue;
      const { dishes } = await call("get_menu", {
        ...filters,
        restaurant_id: r.id,
      });
      const items = group.map((part) => ({
        dish: dishes
          .filter((d) => d.name.toLowerCase().includes(part.query))
          .sort((a, b) => a.price - b.price)[0],
        quantity: part.quantity,
      }));
      if (
        items.some((x) => !x.dish) ||
        items.reduce((n, x) => n + x.quantity * x.dish.price, 0) > available
      )
        continue;
      const [main, ...rest] = items.map((x) => ({
        dish_id: x.dish.id,
        quantity: x.quantity,
      }));
      return preview(await edit({ ...main, additional_items: rest }));
    }
    return refuse(
      "I couldn't find all of those items at one open restaurant within ₹" +
        cap +
        ". Your cart is unchanged.",
    );
  }
  // Preserve browsing context for refinements. An exploratory question must not mutate the cart.
  const refining =
    choices &&
    /^(?:actually |and |but |only |what about |how about )?(?:under|within|below|no |without |avoid |mild|less spicy|spicier|cheaper|veg\b|jain\b|gluten[- ]free)/.test(
      s,
    );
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
  const descriptive =
    /crunchy|crepe|crispy|tangy|fluffy|comfort|rainy|fermented|chocolatey|refreshing|cold day|steamed rice cakes|chashni|fritter|khatt[a-e] paani|brittle/.test(
      s,
    );
  const personal =
    /\b(?:suggest something for me|based on (?:my|past)|my (?:favourites?|favorites?|tastes)|what i (?:like|usually order)|you know me|personalized|personalised)\b/.test(
      raw,
    );
  const semantic =
    descriptive ||
    /(?:in the mood for|i fancy|craving|mood hai|something like|reminds me of|made (?:with|of)|stuffed with|filled with|chahiye|hungry for|split between|pair of|couple of|half an hour|quarter of an hour)/.test(
      raw,
    );
  const shouldExtract =
    (!literalQuery ||
      (descriptive && ["rice", "vada", "chicken"].includes(literalQuery))) &&
    !cuisine &&
    !restaurant &&
    ctx.recommend &&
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
    return ask(
      "I couldn't identify a clear match. Which dish or cuisine would you like?",
    );
  if (plan) {
    constrain(filters, plan, s);
    cap = Math.min(cap, filters.max_price ?? Infinity);
  }
  const suggested =
    plan && plan.dish !== "any" ? plan.dish.toLowerCase() : undefined;
  const inferredCuisine =
    plan && plan.cuisine !== "any" ? plan.cuisine.toLowerCase() : undefined;
  if (
    descriptive &&
    !inferredCuisine &&
    !suggested &&
    !literalQuery &&
    !cuisine &&
    !restaurant
  )
    return ask(
      "I couldn't identify that dish. Can you give me its name or cuisine?",
    );
  const query =
    suggested ?? literalQuery ?? (refining ? choices.query : undefined);
  const targetRestaurant =
    restaurant ?? (refining ? choices.restaurant : undefined);
  const targetRating = rating ?? (refining ? choices.rating : undefined);
  const targetCuisine =
    cuisine ?? inferredCuisine ?? (refining ? choices.cuisine : undefined);
  const browsing =
    !!plan ||
    personal ||
    !!refining ||
    exploring ||
    descriptive ||
    (/\b(?:show|list|suggest|recommend|options|menu|browse|what can|what do|find me some|choices|what’s available)\b/.test(
      s,
    ) &&
      !/^order /.test(s));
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
  if ((changing || setting || removing) && !current)
    return ask(
      cart.items.length
        ? "Which item in your cart should I change?"
        : "Which dish would you like me to order?",
    );
  const remaining = cart.items.filter(
    (d) => !((changing || removing) && d.id === current?.id),
  );
  if (remaining.some((d) => chatConflict(d, filters)))
    return refuse(
      "An existing item conflicts with that restriction. Please clear your cart first.",
    );
  if (removing)
    return preview(
      await edit({ dish_id: current.id, quantity: 0, mode: "set" }),
    );
  const count = refining
    ? choices.quantity
    : setting && /double/.test(s)
      ? current.quantity * 2
      : changing && !setting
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
      await edit({ dish_id: current.id, quantity: count, mode: "set" }),
    );
  }
  if (
    !query &&
    !cuisine &&
    !restaurant &&
    !changing &&
    !browsing &&
    !heatRequested &&
    !/lunch|dinner|breakfast|snack|spicy|spice|no heat|meal|food|dessert|surprise|recommend|something (?:mild|light)|kuch|khana|hungry for/.test(
      s,
    )
  )
    return ask(
      "What are you in the mood for — a dish, a cuisine, or a spice level?",
    );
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
    filters.max_spice = current.spice_level - 1;
    delete filters.min_spice;
  }
  if (changing && remaining.some((d) => chatConflict(d, filters)))
    return refuse(
      "The rest of the cart conflicts with that change. Your cart is unchanged.",
    );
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
  const priority = /cheapest|lowest price|sabse sasta/.test(raw)
    ? "cheapest"
    : /fastest|quickest|sabse jaldi/.test(raw)
      ? "fastest"
      : /highest rated|best rated/.test(raw)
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
    min_rating: targetRating,
  });
  const local = remaining.length ? cart.restaurant?.id : null;
  const candidates = restaurants.filter((r) => !local || r.id === local);
  candidates.sort(
    (a, b) =>
      b.best_match.rating - a.best_match.rating ||
      a.best_match.eta_minutes - b.best_match.eta_minutes,
  );
  const prefs = browsing ? (ctx.memory?.preferences() ?? {}) : {};
  const rerank = browsing && (priority || Object.values(prefs).some(Boolean));
  const pool = [];
  for (const r of candidates) {
    const menu = await call("get_menu", {
      ...options,
      query,
      restaurant_id: r.id,
    });
    const matches = menu.dishes.filter(
      (d) => !query || d.name.toLowerCase().includes(query),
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
    const cartAfter = await edit({
      dish_id: dish.id,
      quantity: count,
      replace_dish_id: changing ? current.id : undefined,
    });
    return preview(cartAfter);
  }
  if (rerank) rankSuggestions(pool, prefs, priority);
  const suggestions = [];
  const seen = new Set();
  for (const d of pool) {
    const family = d.name.split(" (")[0];
    if (seen.has(family)) continue;
    seen.add(family);
    suggestions.push(d);
    if (suggestions.length === 3) break;
  }
  if (suggestions.length) {
    state.choices = {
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
      (Object.values(prefs).some(Boolean)
        ? "I used your tastes to rank the available options.\n"
        : "") +
        lines.join("\n") +
        "\nWhich option would you like?",
      { options: suggestions.map((d) => d.name) },
    );
  }
  const explanation = diagnose({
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
  // Alternatives may relax the requested dish or cuisine only. Never silently substitute.
  if (!changing && (query || targetCuisine || targetRestaurant)) {
    const alternative = (
      await call("search_restaurants", {
        ...options,
        query: undefined,
        min_rating: targetRating,
      })
    ).restaurants
      .filter((r) => !local || local === r.id)
      .filter(
        (r) =>
          (r.cuisine === "Desserts") ===
          (targetCuisine === "desserts" ||
            /jamun|custard|rasmalai|brownie|chikki|ice cream/.test(
              query ?? "",
            )),
      )
      .sort(
        (a, b) =>
          Number(b.cuisine.toLowerCase() === targetCuisine) -
            Number(a.cuisine.toLowerCase() === targetCuisine) ||
          b.best_match.rating - a.best_match.rating,
      )[0];
    if (alternative) {
      const dish = alternative.best_match;
      state.choices = {
        revision: cart.revision,
        items: [dish],
        quantity: count,
      };
      return {
        ...refuse(
          explanation +
            " One alternative is " +
            count +
            " × " +
            dish.name +
            " from " +
            alternative.name +
            " for ₹" +
            dish.price * count +
            " (" +
            dish.eta_minutes +
            " min). Choose option 1 to preview it.",
        ),
        options: [dish.name],
      };
    }
  }
  const browse =
    count > 1 ? "Show options for " + count + " people" : "Show other dishes";
  if (!changing && (query || targetCuisine || targetRestaurant)) {
    return answer(
      "refuse",
      explanation +
        " Your cart is unchanged. Say “" +
        browse +
        "” to search within ₹" +
        cap +
        ".",
      { browse },
    );
  }
  return refuse(
    explanation +
      " Your cart is unchanged. Which constraint would you like to revisit?",
  );
}

export async function callTool(client, name, args, emit) {
  const started = performance.now();
  emit({ type: "tool", name });
  const r = await client.callTool({ name, arguments: args ?? {} });
  const data = r.structuredContent;
  emit({
    type: "result",
    name,
    ms: Math.round(performance.now() - started),
    ok: !r.isError,
    count: data?.restaurants?.length ?? data?.dishes?.length,
    total: data?.total,
  });
  if (r.isError) {
    let e;
    try {
      e = JSON.parse(r.content[0].text);
    } catch {
      throw new Problem("REQUEST", "Please check the request and try again.");
    }
    throw new Problem(e.code, e.message);
  }
  return data;
}
