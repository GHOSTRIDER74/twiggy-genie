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
  const previous = state.preview;
  delete state.preview;
  if (
    /^(?:yes|yes please|yes,? place (?:it|the order)|haan|ha|hanji|haan ji)$/.test(
      raw,
    )
  ) {
    if (!previous)
      return ask(
        "There’s no active approval. Would you like to review your cart?",
      );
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
    /(?:track|status|where is|where’s|kahan hai|cancel (?:my |the )?(?:last )?order)/.test(
      raw,
    )
  ) {
    const order = await call("track_order");
    if (raw.includes("cancel")) {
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
  const {
    s,
    filters,
    quantity,
    query,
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
  const changing =
    /\b(?:swap|replace|instead|less spicy|milder|change .* to|something else)\b/.test(
      s,
    );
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
  const current =
    cart.items.length === 1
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
    !/lunch|dinner|breakfast|snack|spicy|meal|food|dessert|surprise|recommend|something (?:mild|light)|kuch|khana|hungry for/.test(
      s,
    )
  )
    return ask(
      "What are you in the mood for — a dish, a cuisine, or a spice level?",
    );
  if (changing && /less spicy|milder/.test(s)) {
    if (current.spice_level === 1)
      return refuse("That dish is already at the mildest spice level.");
    filters.max_spice = current.spice_level - 1;
    delete filters.min_spice;
  }
  const options = {
    ...filters,
    max_price: Math.max(0, Math.floor(available / count)),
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
  for (const r of candidates) {
    const menu = await call("get_menu", {
      ...options,
      query,
      restaurant_id: r.id,
    });
    const dish = menu.dishes.find((d) => !changing || d.id !== current.id);
    if (!dish) continue;
    const cartAfter = await edit({
      dish_id: dish.id,
      quantity: count,
      replace_dish_id: changing ? current.id : undefined,
    });
    return preview(cartAfter);
  }
  const reason = restaurant
    ? "I couldn’t find a matching open menu at " + restaurant
    : local
      ? "No matching item at " + cart.restaurant.name
      : "I couldn’t find a matching dish in " + profile.city;
  const high = count >= 8 ? " Orders over ₹2,000 need two approvals." : "";
  return refuse(
    reason +
      " for " +
      count +
      " within ₹" +
      cap +
      " and your restrictions." +
      high +
      " Would you like to try another dish?",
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
