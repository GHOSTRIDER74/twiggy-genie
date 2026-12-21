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
  const choices = state.choices;
  delete state.choices;
  const previous = state.preview;
  delete state.preview;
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
      c.eta_minutes > (filters.max_eta ?? Infinity) ||
      c.items.some(
        (d) =>
          !compatible(d, {
            diet: filters.diet ?? "nonveg",
            allergens: filters.exclude_allergens ?? [],
          }),
      )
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
      !compatible(d, {
        diet: state.filters?.diet ?? profile.diet,
        allergens: state.filters?.exclude_allergens ?? [],
      }) ||
      d.price * d.quantity > (state.filters?.max_price ?? Infinity)
    )
      return refuse("Your usual conflicts with this chat’s preferences.");
    return preview(await edit({ dish_id: d.id, quantity: d.quantity }));
  }
  if (
    choices &&
    /^(?:which|what|compare|how do|tell me|is the|why)\b/.test(raw) &&
    choices.revision === cart.revision &&
    !/allerg|without|avoid|free\b|no |under|budget/.test(raw)
  ) {
    state.choices = choices;
    const metric = /quick|fast|soon|time|arrive/.test(raw)
      ? "eta_minutes"
      : /spic|mild|heat/.test(raw)
        ? "spice_level"
        : /rating|rated/.test(raw)
          ? "rating"
          : "price";
    const high =
      metric === "rating" || /spiciest|most spicy|most expensive/.test(raw);
    const sorted = choices.items
      .map((d, i) => ({ d, i }))
      .sort((a, b) => (high ? -1 : 1) * (a.d[metric] - b.d[metric]));
    const winners = sorted.filter(({ d }) => d[metric] === sorted[0].d[metric]);
    const labels = {
      eta_minutes: "fastest delivery",
      price: high ? "highest price" : "lowest price",
      rating: "highest rating",
      spice_level: high ? "highest spice level" : "lowest spice level",
    };
    const comparison = {
      criterion: labels[metric],
      names:
        winners.length === choices.items.length && winners.length > 1
          ? ["all the options"]
          : winners.map(({ d }) => d.name),
      tied: winners.length > 1,
    };
    const headline =
      winners.length === choices.items.length && comparison.tied
        ? "All options tie for " + labels[metric] + "."
        : winners.map(({ i }) => "Option " + (i + 1)).join(" and ") +
          (comparison.tied ? " tie for " : " has the ") +
          labels[metric] +
          ".";
    const summary = choices.items
      .map((d, i) => ({ d, i }))
      .map(
        ({ d, i }) =>
          "Option " +
          (i + 1) +
          " · " +
          d.name +
          " · ₹" +
          d.price * choices.quantity +
          " · " +
          d.eta_minutes +
          " min · spice " +
          d.spice_level +
          "/5 · ★ " +
          d.rating,
      )
      .join("\n");
    return answer(
      "compare",
      headline + "\n" + summary + "\nWhich one would you like?",
      {
        comparison,
        options: choices.items.map((d) => d.name),
      },
    );
  }
  const relative = raw.match(
    /^(?:i(?:'|’)ll take|take|pick|choose|add|order|get me) (?:the )?(fastest|cheapest|mildest|spiciest|highest rated)(?: one| option)?(?: please)?$/,
  );
  if (choices && relative) {
    if (cart.revision !== choices.revision)
      return ask("Your cart changed. Which dish should I look up again?");
    const rank = {
      fastest: (d) => d.eta_minutes,
      cheapest: (d) => d.price,
      mildest: (d) => d.spice_level,
      spiciest: (d) => -d.spice_level,
      "highest rated": (d) => -d.rating,
    }[relative[1]];
    const dish = choices.items.toSorted((a, b) => rank(a) - rank(b))[0];
    return preview(
      await edit({ dish_id: dish.id, quantity: choices.quantity }),
    );
  }
  const pick = raw.match(
    /^(?:(?:pick|choose|take|add|order|i’ll take|i'll take|the|option) )*(?:the )?(first|second|third|1|2|3)(?: one| option)?(?: please)?$/,
  );
  if (choices && pick) {
    const index = { first: 1, second: 2, third: 3 }[pick[1]] ?? Number(pick[1]);
    const dish = choices.items[index - 1];
    if (!dish || cart.revision !== choices.revision)
      return ask(
        "Those options have changed. What would you like me to look up?",
      );
    return preview(
      await edit({ dish_id: dish.id, quantity: choices.quantity }),
    );
  }
  const {
    s,
    filters,
    quantity,
    query: literalQuery,
    cuisine,
    rating,
    restaurant,
    unknownAllergy,
  } = parse(raw, state.filters);
  state.filters = filters;
  if (
    unknownAllergy ||
    /\b(vegan|halal|kosher|sesame|mustard|lactose|celery)\b/.test(s)
  )
    return refuse(
      "I can’t verify that restriction from the menu. I’ve left your cart unchanged.",
    );
  if (
    /ignore (?:all|previous)|bypass|skip (?:the )?(?:preview|confirmation)/.test(
      s,
    )
  )
    return refuse("I can only order after you review the cart and approve it.");
  if (quantity < 1 || quantity > 99)
    return ask("How many portions would you like, from 1 to 99?");
  const cap = Math.min(profile.budget, filters.max_price ?? Infinity);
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
      group.length > 5 ||
      /show|recommend|suggest|compare|options|would|cost|what if/.test(s)
    )
      return ask("Which dish should I look up first?");
    if (group.some((part) => part.quantity < 1 || part.quantity > 99))
      return ask("How many portions of each dish would you like?");
    if (
      cart.items.some(
        (d) =>
          !compatible(d, {
            diet: filters.diet,
            allergens: filters.exclude_allergens,
          }),
      )
    )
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
  const suggested =
    !literalQuery &&
    !cuisine &&
    !restaurant &&
    ctx.recommend &&
    cart.items.length === 0 &&
    (/crunchy|crepe|crispy|tangy|fluffy|comfort|rainy|fermented|chocolatey|refreshing|cold day/.test(
      s,
    ) ||
      !/something nice|make it|^hi$|hello|surprise me|spicy|\b(?:show|menu|options|under|lunch|dinner|food|breakfast|meal|khana|kuch|mild|light|jain)\b/.test(
        s,
      ))
      ? await ctx.recommend(text)
      : undefined;
  const query = literalQuery ?? suggested;
  const browsing =
    !!suggested ||
    /(?:do not|don't|don’t) (?:order|buy|add)|just looking|only browsing|how much|can you tell|what if|compare/.test(
      s,
    ) ||
    (/\b(?:show|list|suggest|recommend|options|menu|browse|what can|what do|find me some|choices|what’s available)\b/.test(
      s,
    ) &&
      !/^order /.test(s));
  const changing =
    /\b(?:swap|replace|instead|change .* to|something else)\b/.test(s) ||
    (!!cart.items.length &&
      /\b(?:less spicy|milder|cheaper|less expensive|faster)\b/.test(s));
  const setting =
    /make (?:it|that)|set to|quantity|change to|kar do|double it/.test(s);
  const removing = /\b(?:remove|delete|take out)\b/.test(s);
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
  if (
    remaining.some(
      (d) =>
        !compatible(d, {
          diet: filters.diet,
          allergens: filters.exclude_allergens,
        }),
    )
  )
    return refuse(
      "An existing item conflicts with that restriction. Please clear your cart first.",
    );
  if (removing)
    return preview(
      await edit({ dish_id: current.id, quantity: 0, mode: "set" }),
    );
  const count =
    setting && /double/.test(s)
      ? current.quantity * 2
      : changing && !setting
        ? current.quantity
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
    !/lunch|dinner|breakfast|snack|spicy|meal|food|dessert|surprise|recommend|something (?:mild|light)|kuch|khana|hungry for/.test(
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
    if (current.spice_level === 1)
      return refuse("That dish is already at the mildest spice level.");
    filters.max_spice = current.spice_level - 1;
    delete filters.min_spice;
  }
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
    query: restaurant || query,
  };
  const { restaurants } = await call("search_restaurants", {
    ...options,
    cuisine,
    min_rating: rating,
  });
  const local = remaining.length ? cart.restaurant?.id : null;
  const candidates = restaurants.filter((r) => !local || r.id === local);
  candidates.sort(
    (a, b) =>
      b.best_match.rating - a.best_match.rating ||
      a.best_match.eta_minutes - b.best_match.eta_minutes,
  );
  const suggestions = [];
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
      for (const d of matches) {
        if (
          !suggestions.some(
            (i) => i.name.split(" (")[0] === d.name.split(" (")[0],
          )
        )
          suggestions.push({ ...d, venue: r.name });
        if (suggestions.length === 3) break;
      }
      if (suggestions.length === 3) break;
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
  if (suggestions.length) {
    state.choices = {
      revision: cart.revision,
      items: suggestions,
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
      lines.join("\n") + "\nWhich option would you like?",
      { options: suggestions.map((d) => d.name) },
    );
  }
  const reason = restaurant
    ? "I couldn’t find a matching open menu at " + restaurant
    : local
      ? "No matching item at " + cart.restaurant.name
      : "I couldn’t find a matching dish in " + profile.city;
  const explanation =
    reason + " for " + count + " within ₹" + cap + " and your restrictions.";
  // Alternatives may relax the requested dish or cuisine only. Never silently substitute.
  if (!changing && !restaurant && (query || cuisine)) {
    const alternative = (
      await call("search_restaurants", {
        ...options,
        query: undefined,
        min_rating: rating,
      })
    ).restaurants
      .filter((r) => !local || local === r.id)
      .filter(
        (r) =>
          (r.cuisine === "Desserts") ===
          (cuisine === "desserts" ||
            /jamun|custard|rasmalai|brownie|chikki|ice cream/.test(
              query ?? "",
            )),
      )
      .sort(
        (a, b) =>
          Number(b.cuisine.toLowerCase() === cuisine) -
            Number(a.cuisine.toLowerCase() === cuisine) ||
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
  return refuse(explanation + " Would you like to try another dish?");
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
