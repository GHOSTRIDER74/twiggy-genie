import {
  boundary,
  discuss,
  goalContext,
  nutritionTurn,
  pairTurn,
  resetContext,
} from "./dialogue.js";
import {
  fitsGoals,
  matchScore,
  explainGoal,
  extractGoals,
  unknownNutrition,
} from "./goals.js";
import { exploreTurn, chatConflict } from "./explore.js";
import { diagnose, proposeAlternative } from "./availability.js";
import { constrain } from "./food-intent.js";
import { mealRequest } from "./meals.js";
import { rankSuggestions } from "./memory.js";
import { followUp } from "./choices.js";
import { parse, separateOrders } from "./intent.js";
import { compatible, Problem, within } from "./catalog.js";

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
  const pair = state.pair;
  delete state.pair;
  const previous = state.preview;
  delete state.preview;
  if (
    state.unverified &&
    (ctx.explore ||
      !/^(?:show unverified ideas|clear(?: my| the)? cart|reset|start over|empty cart|no|stop|track my order|cancel my order)$/.test(
        raw,
      ))
  ) {
    return refuse(
      unknownNutrition +
        " Say “show unverified ideas” to drop the nutrition target, or start over.",
    );
  }
  if (ctx.explore) {
    delete state.miss;
    delete state.discovery;
    delete state.party;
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
      resetContext(state);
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
      if (e.code === "PREVIEW")
        return refuse(
          "That preview expired or changed. Review the cart again before confirming.",
        );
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
    resetContext(state);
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
    const last = history().find((o) => o.status !== "CANCELLED" && !o.group_id);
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
  const normalized = raw
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "");
  const stop = boundary(normalized, profile);
  if (stop) {
    // A negated order may also be a new restriction, e.g. "don't add nuts".
    // Keep exclusions even when declining the edit. Discard any prior approval.
    if (stop.kind === "paused") {
      const { exclude_allergens } = parse(normalized, state.filters).filters;
      state.filters = { ...state.filters, exclude_allergens };
    }
    return stop;
  }
  if (/^(?:add|preview|take|choose) (?:both|the pair)(?: please)?$/.test(raw)) {
    if (!pair || pair.revision !== cart.revision)
      return ask("I need a current pair of dishes. Should I find two options?");
    const [a, b] = pair.items;
    const f = state.filters ?? {};
    if (
      pair.items.some((d) => chatConflict(d, f) || !compatible(d, profile)) ||
      cart.total + a.price + b.price >
        Math.min(profile.budget, f.max_price ?? Infinity)
    )
      return refuse("That pair no longer fits your limits.");
    delete state.party;
    return preview(
      await edit({
        dish_id: a.id,
        additional_items: [{ dish_id: b.id, quantity: 1 }],
      }),
    );
  }
  const parsedGoals = extractGoals(normalized);
  if (choices && !parsedGoals.nutrition) {
    const next = followUp(
      raw,
      choices,
      cart,
      Math.min(profile.budget, state.filters?.max_price ?? Infinity),
    );
    if (next?.dish) {
      delete state.discovery;
      delete state.miss;
      if (
        [next.dish, ...cart.items].some((d) => chatConflict(d, state.filters))
      )
        return refuse(
          "That choice conflicts with the updated limits. Your cart is unchanged.",
        );
      return preview(
        await edit({ dish_id: next.dish.id, quantity: next.quantity }),
      );
    }
    if (next) {
      if (!next.stale) state.choices = choices;
      return next;
    }
  }
  if (/^(?:hello|hi|hey|namaste|help|what can you do)(?: genie)?$/.test(raw)) {
    return ask(
      "I can find dishes in " +
        profile.city +
        " and compare prices and delivery times" +
        within(Math.min(profile.budget, state.filters?.max_price ?? Infinity)) +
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
    invalidQuantity,
    query: literalQuery,
    cuisine,
    rating,
    restaurant,
    invalidSpice,
    contradictoryHeat,
    heatRequested,
    unknownAllergy,
  } = parse(raw, state.filters);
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
  if (
    /(?:without|no|avoid) (?:onion|garlic|pyaaz|pyaz|lehsun|lahsun)/.test(s) ||
    unknownAllergy ||
    /\b(vegan|halal|kosher|sesame|mustard|lactose|celery)\b/.test(s)
  )
    return refuse(
      "I can’t verify that restriction from the menu. I’ve left your cart unchanged.",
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
  let cap = Math.min(profile.budget, filters.max_price ?? Infinity);
  const relaxing = raw === "show unverified ideas" && state.unverified;
  const refined =
    !!(choices || state.discovery) &&
    /^(?:(?:actually|and|but|only|what about|how about|please|instead)[, ]+)*(?:under|within|below|no |without |avoid |mild|less spicy|spicier|cheaper|veg\b|jain\b|gluten[- ]free|nothing (?:too )?heavy|make sure|ensure |keep |same |more |something (?:indian|chinese)|today |i want |spice |max spice|just |with |in \d+ min)/.test(
      s,
    );
  const context = relaxing
    ? { ...state.unverified, quantitative: false, compare: false }
    : goalContext(normalized, parsedGoals, state.discovery, refined);
  if (!relaxing) {
    context.query = literalQuery ?? (refined ? choices?.query : undefined);
    context.cuisine = cuisine ?? (refined ? choices?.cuisine : undefined);
  }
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

  delete state.miss;
  const pairReply = await pairTurn(s, state, cart, cap, call, context);
  if (pairReply) return pairReply;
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
  const exploring =
    /^(?:could you tell|how spicy|how hot|what allergens|is that|is this|tell me|can you tell|would you|do you have|is there|what about|how about|what is|what's|are there|can you show|can you find|could you suggest|which|does |is (?:it|the) )/.test(
      s,
    ) ||
    /(?:do not|don't|don’t) (?:order|buy|add)|just looking|only browsing|how much|can you tell|what if|compare/.test(
      s,
    );
  const separate =
    !restaurant &&
    !/\b(?:vs|versus|compare|between|pair|swap|replace|remove|change|instead|make it|how much|cost|what if)\b/.test(
      s,
    ) &&
    separateOrders(raw.replace(/\bor\b/g, "and"));
  if (separate && /\bor\b/.test(s))
    return ask("Which of those should I look up first?");
  if (separate) {
    // Limits from the whole message are already in state.filters.
    const reply = await respond(separate.first, ctx);
    const names = separate.rest.join(" and ");
    const note =
      names[0].toUpperCase() +
      names.slice(1) +
      (separate.rest.length > 1 || names === "sweets" ? " need" : " needs") +
      " a separate order because no restaurant sells them together. Ask me for " +
      names +
      " after this one.";
    return {
      ...reply,
      text: reply.text + "\n\n" + note,
      // Dish cards show this line in place of the numbered text.
      ...(reply.cardLead && { cardLead: reply.cardLead + "\n" + note }),
    };
  }
  if (
    /\bor\b/.test(s) &&
    s.split(/\s+or\s+/).filter((part) => parse(part).query).length > 1
  )
    return ask("Which of those dishes should I look up first?");
  const group = s
    .split(/\s+(?:and|plus|aur|\+)\s+/)
    .filter((part) => !/^(?:no |avoid |without |exclude |skip )/.test(part))
    .map((part) => parse(part))
    .filter((x) => x.query);
  if (
    !discoveryOnly &&
    group.length > 1 &&
    !/swap|replace|remove|change|instead|make it/.test(s)
  ) {
    if (
      exploring ||
      group.length > 5 ||
      /show|recommend|suggest|compare|options|would(?! (?:also )?(?:like|love))|cost|what if/.test(
        s,
      )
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
      "I couldn't find all of those items at one open restaurant" +
        within(cap) +
        ". Your cart is unchanged.",
    );
  }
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
  const timing =
    mealRequest(s, ctx.now ?? Date.now()) ??
    (refined && state.discovery?.meal
      ? mealRequest(state.discovery.meal, ctx.now ?? Date.now())
      : undefined);
  const timeBrowse =
    !!timing &&
    !/\b(?:add|order|remove|swap|replace|delete|change|make it|buy|send|get me|bring|instead)\b/.test(
      s,
    ) &&
    (timing.automatic ||
      /^(?:breakfast|lunch|dinner|snacks?|late[ -]night|nashta)\b|\b(?:show|suggest|recommend|ideas|options|what|picks)\b/.test(
        s,
      ));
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
    return ask(
      "I couldn't identify a clear match. Which dish or cuisine would you like?",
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
    !(filters.max_price != null && /^order (?:me )?something\b/.test(s)) &&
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
  const priority = /cheapest|lowest price|sabse sasta|\bbroke\b/.test(raw)
    ? "cheapest"
    : /fastest|quickest|sabse jaldi/.test(raw) ||
        (context.occasion === "short break" &&
          (!plan || plan.priority === "any"))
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
    include_dishes: browsing && !targetRestaurant ? true : undefined,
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
  const meal =
    browsing && !targetRestaurant && !query ? timing?.meal : undefined;
  const rerank =
    browsing &&
    (meal ||
      context.goals.length ||
      priority ||
      /\bspiciest\b/.test(s) ||
      Object.values(prefs).some(Boolean));
  const pool = [];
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
    const cartAfter = await edit({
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
    return preview(cartAfter);
  }
  // A named meal narrows the eligible pool when possible. An implicit meal
  // only breaks ties after explicit priorities and saved preferences.
  const matchesMeal = meal ? pool.filter((d) => meal.dishes.test(d.name)) : [];
  const ranked = matchesMeal.length && !timing.automatic ? matchesMeal : pool;
  if (meal && !timing.automatic) context.meal = meal.name.toLowerCase();
  if (rerank) {
    rankSuggestions(ranked, prefs, priority, meal);
    if (context.goals.length && !priority)
      ranked.sort((a, b) => matchScore(b, context) - matchScore(a, context));
  }
  if (/\bspiciest\b/.test(s))
    ranked.sort((a, b) => b.spice_level - a.spice_level);
  const suggestions = [];
  const seen = new Set();
  for (const d of ranked) {
    const family = d.name.split(" (")[0];
    if (seen.has(family)) continue;
    seen.add(family);
    suggestions.push(d);
    if (suggestions.length === 3) break;
  }
  if (suggestions.length) {
    state.discovery = context;
    const rationale = explainGoal(context, suggestions);
    const preferences = Object.values(prefs).filter(Boolean);
    const reason = [
      rationale,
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
        grounded: !!(contextual || context.nutrition || refined || meal),
        options: suggestions.map((d) => d.name),
      },
    );
  }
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

export async function callTool(client, name, args, emit) {
  const started = performance.now();
  emit({ type: "tool", name });
  // An absent limit reaches the tools as an omitted filter.
  const limits = Object.entries(args ?? {}).filter(([, v]) => v !== Infinity);
  const r = await client.callTool({
    name,
    arguments: Object.fromEntries(limits),
  });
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
