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
import { rankSuggestions } from "./memory.js";
import { followUp, onList, portionsOf, several } from "./choices.js";
import {
  expandVenue,
  parse,
  separateOrders,
  settle,
  splitWants,
} from "./intent.js";
import { compatible, Problem, within } from "./catalog.js";
import { listVenues, venueNamed } from "./venues.js";
import { mealAt, mealRequest } from "./meals.js";
import { agreed, plainly, unlistedDish } from "./phrases.js";
import { conditions, weatherRequest } from "./weather.js";
import {
  allergenQuestion,
  allowAgain,
  aside,
  guarded,
  inCrisis,
  limitsOf,
  noted,
  support,
  timeless,
  undecided,
  unlabelled,
} from "./guard.js";
import { whyThis } from "./foryou.js";
import {
  nextStop,
  planStops,
  position,
  queuedStop,
  queueStop,
  sells,
  spent,
  stopFor,
  syncStop,
  tripLabel,
  tripView,
} from "./trip.js";

// Restrictions the menu has no label for.
const swaps = ["Swap it for something else", "Clear cart"];
const unverifiable =
  /(?:without|no|avoid) (?:onion|garlic|pyaaz|pyaz|lehsun|lahsun)|\b(?:vegan|halal|kosher|sesame|mustard|lactose|celery)\b/;
const answer = (kind, text, extra = {}) => ({ kind, text, ...extra });
const ask = (text) => answer("clarify", text);
const refuse = (text) => answer("refuse", text);
function review(p, extra = false, place = "") {
  const lines = p.items.map(
    (d) => d.quantity + " × " + d.name + " (₹" + d.price * d.quantity + ")",
  );
  const prompt = extra
    ? "This is above ₹2,000. Please say “yes” a second time to confirm."
    : "Say “yes” to place this order, or tell me what to change.";
  return answer(
    extra ? "challenge" : "preview",
    place +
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
const approval =
  /^(?:yes|yeah|yep|yup|sure|confirm|go ahead|haan|ha|hanji|place it)\b/;
export async function respond(text, ctx) {
  const { state } = ctx;
  if (inCrisis(text)) {
    delete state.preview;
    return answer("details", support, { grounded: true });
  }
  let request = settle(plainly(text));
  // "Yes?" asks a question. Only a plain "yes" may spend money.
  const clear = !ctx.explore && !text.includes("?") && agreed(request);
  if (state.preview && /\?\s*$/.test(text) && approval.test(request))
    request = "ok";
  else if (clear && state.preview) request = "yes";
  else if (clear === "order") request = "place the order";
  // "Yes, at 7 pm" approves an order that Genie can't place. Dropping the time
  // here would turn it into a plain "yes".
  const timed = approval.test(request) && timeless(request) !== request;
  if (timed) request = state.preview ? request : timeless(request);
  const asked = request;
  const limited =
    ctx.explore || (!timed && approval.test(request))
      ? []
      : limitsOf(request, ctx.profile);
  request = timed && state.preview ? "ok" : timeless(request) || request;
  const before = state.filters;
  const { choices: shown, preview: held } = state;
  const meaty =
    /\bnon[- ]?veg/.test(parse(request).s) && !/ and |,/.test(request);
  let reply = await turn(request, {
    ...ctx,
    call: guarded(ctx.call, meaty && ((d) => d.veg_type !== "veg")),
  });
  const unknown = !ctx.explore && unlabelled(asked);
  if (unknown && !state.cautions?.includes(unknown))
    state.cautions = [...(state.cautions ?? []), unknown].slice(-5);
  const changes = noted(before, state.filters);
  // The list stays up, so picking from it is checked against the new limit.
  if (reply.lost && changes.length && shown) state.choices = shown;
  if (reply.lost && changes.length)
    reply = ask(
      "Noted. I’ll leave out " +
        changes.join(" and ") +
        " in this chat. What would you like to eat?",
    );
  if (limited.length && reply.lost)
    reply = ask(limited.join(" ") + " What would you like to eat?");
  else if (limited.length && ["preview", "options"].includes(reply.kind)) {
    const lead = limited.join(" ");
    reply = {
      ...reply,
      grounded: true,
      text: lead + "\n\n" + reply.text,
      ...(reply.cardLead && { cardLead: lead + "\n" + reply.cardLead }),
    };
  }
  // "No dairy" deserves an answer about dairy, not a line about the heat.
  const left = noted(
    { ...state.filters, exclude_allergens: before?.exclude_allergens },
    state.filters,
  );
  if (
    left.length &&
    !reply.grounded &&
    ["preview", "options"].includes(reply.kind)
  ) {
    const lead =
      "I left out " + left.join(" and ") + ", going by the menu’s labels.";
    reply = {
      ...reply,
      grounded: true,
      text: lead + "\n\n" + reply.text,
      ...(reply.cardLead && { cardLead: lead + "\n" + reply.cardLead }),
    };
  }
  if (state.cautions?.length && ["preview", "challenge"].includes(reply.kind))
    reply = {
      ...reply,
      grounded: true,
      text:
        reply.text +
        "\n\nThe menu can’t tell me about " +
        state.cautions.join(" or ") +
        ". Please check with the restaurant before you say yes.",
    };
  if (reply.kind === "options" && ctx.state.choices)
    ctx.state.shown = ctx.state.choices;
  // Never answer a question about the list by forgetting the list.
  const drink =
    reply.lost &&
    /\b(?:coffee|tea|chai|juice|lassi|milkshake|shake|smoothie|soda|coke|pepsi|sprite|beer|wine|water|drinks?|beverages?)\b/.exec(
      request.toLowerCase(),
    )?.[0];
  if (drink)
    reply = ask(
      "No menu here lists " +
        drink +
        ". I can find meals, snacks and sweets. What would you like to eat?",
    );
  // Keep an unclear reply from losing the order that is waiting for a "yes".
  if (reply.lost && held && !ctx.explore) {
    state.preview = held;
    if (shown) state.choices = shown;
    return answer(
      held.second ? "challenge" : "preview",
      "I’m not sure what you meant. Nothing is ordered yet. Say “yes” to place the ₹" +
        held.total +
        " order from " +
        held.restaurant.name +
        ", or tell me what to change.",
      { cart: held, grounded: true, trip: tripView(state.trip) },
    );
  }
  if (reply.lost && shown) {
    ctx.state.choices = shown;
    const names = shown.items.map((d) => d.name);
    reply = answer(
      "clarify",
      names.length > 1
        ? "I’m not sure which dish you mean. Say a number from 1 to " +
            names.length +
            ", “the cheapest one”, or name something else."
        : "Did you mean " + names[0] + "? Say “add it”, or name another dish.",
      { options: names },
    );
  }
  const unlisted = unlistedDish(request);
  if (unlisted && ["preview", "options"].includes(reply.kind)) {
    const lead =
      "No menu here lists " + unlisted + ". This is the closest I found.";
    reply = {
      ...reply,
      grounded: true,
      text: lead + "\n\n" + reply.text,
      ...(reply.cardLead && { cardLead: lead }),
    };
  }
  const trip = reply.trip ?? tripView(ctx.state.trip);
  return trip ? { ...reply, trip } : reply;
}
async function turn(text, ctx) {
  const { state, call, profile, history } = ctx;
  const raw = expandVenue(
    text
      .toLowerCase()
      .trim()
      .replace(/[.!?]+$/, ""),
    profile.city,
  );
  // Bring the next restaurant's order into the empty cart for its own review.
  async function advance(lead, extra = {}) {
    const { trip } = state;
    const { filters } = state;
    resetContext(state);
    const stop = nextStop(trip);
    if (!stop) {
      const view = tripView(trip);
      delete state.trip;
      const placed = trip.stops.filter((s) => s.status === "placed");
      return answer(
        extra.order ? "placed" : "empty",
        lead +
          (placed.length > 1
            ? " That’s all " +
              placed.length +
              " orders, ₹" +
              spent(trip) +
              " together."
            : ""),
        { ...extra, trip: view },
      );
    }
    stop.status = "now";
    state.filters = { ...filters };
    if (trip.limit != null) {
      const left = trip.limit - spent(trip);
      if (left > 0) state.filters.max_price = left;
    }
    let reply;
    try {
      if (stop.text) reply = await turn(stop.text, ctx);
      else {
        const [main, ...rest] = stop.items.map(({ dish_id, quantity }) => ({
          dish_id,
          quantity,
        }));
        const current = await call("view_cart");
        reply = await preview(
          await call("add_to_cart", {
            ...main,
            additional_items: rest,
            expected_revision: current.revision,
          }),
        );
      }
    } catch (e) {
      if (!(e instanceof Problem)) throw e;
      stop.status = "skipped";
      reply = refuse(
        "I couldn’t start the order from " +
          stop.restaurant +
          ". " +
          e.message +
          ".",
      );
    }
    return {
      ...reply,
      ...extra,
      grounded: true,
      text: lead + "\n\n" + reply.text,
      ...(reply.cardLead && { cardLead: lead + "\n" + reply.cardLead }),
    };
  }
  function together() {
    const view = tripView(state.trip);
    return view.partial
      ? ""
      : " Together they come to ₹" +
          view.total +
          ", with a yes for each order.";
  }
  // Keep a dish from another restaurant as the next order.
  async function queue(cart, dish, quantity) {
    const limit = state.filters?.max_price ?? Infinity;
    const waiting = (state.trip?.stops ?? []).reduce(
      (n, s) => n + (s.status === "next" ? (s.total ?? 0) : 0),
      cart.total,
    );
    if (
      dish.price * quantity > profile.budget ||
      waiting + dish.price * quantity > limit
    )
      return refuse(
        "That would exceed your ₹" +
          Math.min(limit, profile.budget) +
          " limit. Your cart is unchanged.",
      );
    if (!queueStop(state, cart, dish, quantity))
      return refuse(
        "I can line up three orders at a time. Place or skip one first.",
      );
    if (limit !== Infinity) state.trip.limit ??= limit;
    const reply = await preview(cart);
    const { restaurant } = state.trip.stops.find(
      (s) => s.status === "next" && s.restaurant_id === dish.restaurant_id,
    );
    return {
      ...reply,
      grounded: true,
      text:
        dish.name +
        " from " +
        restaurant +
        " will be a separate order, because each cart holds one restaurant." +
        together() +
        "\n\n" +
        reply.text,
    };
  }
  // Split one request over the fewest restaurants that can cover it.
  async function link(wants, cart, filters) {
    const limit = filters.max_price ?? Infinity;
    const missing = wants.filter((w) => w.query && !w.kitchens.size);
    const exact = wants.filter(
      (w) =>
        w.kitchens.size &&
        w.query &&
        !/\b(?:show|suggest|recommend|options|ideas|find|browse)\b/.test(
          w.clause,
        ),
    );
    const loose = wants.filter((w) => w.kitchens.size && !exact.includes(w));
    if (exact.some((w) => w.quantity < 1 || w.quantity > 99))
      return ask("How many portions of each dish would you like?");
    if (cart.items.some((d) => chatConflict(d, filters)))
      return refuse(
        "An item in your cart conflicts with your new preferences. Clear the cart first.",
      );
    // Leave enough of a shared limit for the dishes still to be chosen.
    let least = 0;
    if (limit !== Infinity)
      for (const w of loose) {
        const { restaurants } = await call("search_restaurants", {
          ...filters,
          query: w.query,
          cuisine: w.query ? undefined : w.cuisine,
        });
        const prices = restaurants.map((r) => r.min_price);
        if (prices.length) least += Math.min(...prices) * w.quantity;
      }
    const settings = {
      call,
      filters: { ...filters, query: undefined },
      cart,
      budget: profile.budget,
      signals: ctx.memory?.signals() ?? {},
    };
    const share = (limit / wants.length) * loose.length;
    let plan = await planStops(exact, {
      ...settings,
      limit: least ? limit - Math.max(least, share) : limit,
    });
    if (plan.failed.length && least)
      plan = await planStops(exact, { ...settings, limit: limit - least });
    if (plan.total > limit)
      return refuse(
        "Together those come to at least ₹" +
          plan.total +
          ", above your ₹" +
          limit +
          " limit. Your cart is unchanged.",
      );
    const names = (list) => [...new Set(list.map((w) => w.name))].join(" or ");
    const notes = [
      missing.length &&
        "No menu here lists " +
          names(missing) +
          ", so I left " +
          (missing.length > 1 ? "them" : "it") +
          " out.",
      plan.failed.length &&
        "I couldn’t find " +
          names(plan.failed) +
          (plan.failed.some((w) => w.restaurant)
            ? " at the restaurant you named"
            : " in " +
              profile.city +
              " that fits your preferences and limits") +
          ".",
    ].filter(Boolean);
    const known = cart.items.length
      ? plan.stops.filter(
          (rows) => rows[0].restaurant_id === cart.restaurant.id,
        )
      : [];
    const others = plan.stops.filter((rows) => !known.includes(rows));
    const stops = [
      ...others.map((rows) => stopFor(rows)),
      ...loose.map((w) => ({
        status: "next",
        label: w.name,
        cuisine: [...w.kitchens][0],
        text: w.clause.replace(/^(?:also|then) /, ""),
      })),
    ];
    if (!stops.length && !known.length)
      return answer("refuse", notes.join(" ") + " Your cart is unchanged.", {
        browse: "Show other dishes",
      });
    let current = cart;
    if (known.length)
      for (const d of known[0])
        current = await call("add_to_cart", {
          dish_id: d.id,
          quantity: d.quantity,
          expected_revision: current.revision,
        });
    const pending = (state.trip?.stops ?? []).filter(
      (s) => s.status === "next",
    );
    const all = [
      ...(current.items.length ? [stopFor(current.items, "now")] : []),
      ...pending,
      ...stops,
    ];
    if (all.length > 3) {
      const extra = all.splice(3);
      notes.push(
        "I can line up three orders at a time, so " +
          extra.map((s) => s.label ?? s.items[0].name).join(" and ") +
          " can wait.",
      );
    }
    state.trip = { stops: all, ...(limit !== Infinity && { limit }) };
    state.filters = filters;
    const lead = (
      all.length > 1
        ? "This takes " +
          all.length +
          " orders, because no single restaurant sells everything here.\n" +
          all
            .map(
              (s, i) =>
                i +
                1 +
                ". " +
                (s.items
                  ? tripLabel(s) + " from " + s.restaurant + ", ₹" + s.total
                  : s.label + ", to choose together"),
            )
            .join("\n") +
          "\n" +
          together().trim()
        : ""
    ).trim();
    const intro = [lead, ...notes].filter(Boolean).join("\n");
    if (!current.items.length) {
      const reply = await advance(intro);
      return intro ? reply : { ...reply, text: reply.text.trim() };
    }
    const reply = await preview(current);
    return {
      ...reply,
      grounded: true,
      text: (intro ? intro + "\n\n" : "") + reply.text,
    };
  }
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
  let choices = state.choices;
  delete state.choices;
  const venues = state.venues;
  delete state.venues;
  const regulars = state.regulars;
  delete state.regulars;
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
    return exploreTurn(ctx, cart, async (dish) =>
      cart.restaurant && cart.restaurant.id !== dish.restaurant_id
        ? queue(cart, dish, 1)
        : preview(
            await call("add_to_cart", {
              dish_id: dish.id,
              expected_revision: cart.revision,
            }),
          ),
    );
  }
  if (
    /^(?:yes|yes please|yeah|yep|yup|sure|go ahead|yes,? go ahead|confirm|yes,? (?:confirm|do it|order(?: it| now)?)|yes,? place (?:it|the order|them|both|all)|yes(?: to)? (?:both|all)|place (?:it|both|them all)|haan|ha|hanji|haan ji)$/.test(
      raw,
    )
  ) {
    if (!previous) {
      if (choices?.items.length !== 1)
        return ask(
          "There’s no active approval. What would you like to review?",
        );
      // A "yes" to a suggestion is not a "yes" to an order the diner has seen.
      state.choices = choices;
      return ask(
        "There’s no active approval yet. Say “option 1” to preview " +
          choices.items[0].name +
          " first.",
      );
    }
    const running = state.trip ? spent(state.trip) + previous.total : 0;
    if (running > 2000 && previous.total <= 2000 && !previous.second) {
      state.preview = { ...previous, second: true };
      return answer(
        "challenge",
        "With this one your orders come to ₹" +
          running +
          ", above ₹2,000. Please say “yes” a second time to confirm.",
        { cart: previous },
      );
    }
    try {
      const order = await call("place_order", {
        confirmation_id: previous.confirmation_id,
        confirm_high_value: !!previous.second,
      });
      const lead =
        "Order placed at " +
        order.restaurant.name +
        " for ₹" +
        order.total +
        ". I’ll keep you updated here.";
      const stop = state.trip?.stops.find((s) => s.status === "now");
      if (stop) {
        Object.assign(stop, stopFor(order.items, "placed"));
        return await advance(lead, { order });
      }
      resetContext(state);
      return answer("placed", lead, { order });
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
  const polite = raw === "thanks";
  if (
    polite ||
    (previous &&
      /^(?:ok|okay|k|fine|cool|great|perfect|nice|sounds good|looks good|looks great|that works)$/.test(
        raw,
      ))
  ) {
    if (choices) state.choices = choices;
    if (!previous)
      return answer("details", "You’re welcome. I’m here when you’re hungry.");
    // Only a clear "yes" may spend money, so ask for it again.
    state.preview = previous;
    return answer(
      previous.second ? "challenge" : "preview",
      "Nothing is ordered yet. Say “yes” to place the ₹" +
        previous.total +
        " order from " +
        previous.restaurant.name +
        ".",
      { cart: previous, grounded: true },
    );
  }
  if (/^(?:no|nope|nahi|stop|never mind|don’t order|cancel)$/.test(raw))
    return answer("paused", "I’ve stopped checkout. Your cart is unchanged.");
  const queued = queuedStop(state.trip, raw);
  if (queued) {
    queued.status = "skipped";
    const rest = nextStop(state.trip);
    return answer(
      "details",
      "I dropped the " +
        (queued.restaurant ? "order from " + queued.restaurant : queued.label) +
        "." +
        (rest ? "" : " Say “review my cart” to finish this one."),
    );
  }
  const skipping = /^(?:skip|skip (?:it|this|this one|this order))$/.test(raw);
  if (
    state.trip &&
    (skipping || /^(?:next|next order|continue|move on)$/.test(raw))
  ) {
    const current = await call("view_cart");
    if (current.items.length && !skipping) return preview(current);
    if (current.items.length)
      await call("add_to_cart", {
        mode: "clear",
        expected_revision: current.revision,
      });
    const stop = state.trip.stops.find((s) => s.status === "now");
    if (stop) stop.status = "skipped";
    return advance(
      stop?.restaurant
        ? "Skipped " + stop.restaurant + "."
        : "On to the next order.",
    );
  }
  const reference = raw.match(
    /^(?:please )?(track|cancel) (?:my |the )?orders?(?: (?:from|at|with) (.+?))?(?: please)?$/,
  );
  const moving = (o) => !["DELIVERED", "CANCELLED"].includes(o.status);
  const joined = (ctx.joined?.() ?? []).filter(moving);
  const cancelling = /^(?:please )?cancel\b/.test(raw);
  // A diner can follow a group order they joined, but only its host can cancel.
  if (
    joined.length &&
    (reference ||
      /^(?:please )?(?:track|status|where is|where’s|kahan hai|cancel (?:my |the )?(?:last )?order)/.test(
        raw,
      ))
  ) {
    const at = reference?.[2];
    const from = (o) => !at || o.restaurant.name.toLowerCase() === at;
    const own = history().some(
      (o) =>
        from(o) &&
        (cancelling ? ["PLACED", "ACCEPTED"].includes(o.status) : moving(o)),
    );
    const order = joined.find(from);
    if (order && !own)
      return cancelling
        ? refuse(
            "The group order from " +
              order.restaurant.name +
              " belongs to its host, so only they can cancel it.",
          )
        : answer(
            "tracking",
            "Your group order from " +
              order.restaurant.name +
              " is " +
              order.status.replaceAll("_", " ").toLowerCase() +
              ". The host manages it.",
            { order },
          );
  }
  if (reference) {
    const states =
      reference[1] === "cancel"
        ? ["PLACED", "ACCEPTED"]
        : ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY"];
    const mine =
      reference[1] === "track" ? [...history(), ...joined] : history();
    const active = mine.filter(
      (o) =>
        states.includes(o.status) &&
        (!reference[2] || o.restaurant.name.toLowerCase() === reference[2]),
    );
    if (reference[2] && !active.length)
      return refuse(
        reference[1] === "cancel"
          ? "No order from there can still be cancelled."
          : "You have no active order from there.",
      );
    if (active.length > 1) {
      const names = active.map(
        (o) =>
          o.restaurant.name +
          ", " +
          o.status.replaceAll("_", " ").toLowerCase(),
      );
      if (reference[1] === "track")
        return answer(
          "tracking",
          "You have " +
            active.length +
            " orders on the way.\n" +
            names.map((n, i) => i + 1 + ". " + n).join("\n"),
          { order: active[0] },
        );
      return answer("clarify", "Which order should I cancel?", {
        prompts: active.map((o) => "Cancel my order from " + o.restaurant.name),
      });
    }
    if (reference[2]) {
      const [order] = active;
      return reference[1] === "track"
        ? answer(
            "tracking",
            "Your order from " +
              order.restaurant.name +
              " is " +
              order.status.replaceAll("_", " ").toLowerCase() +
              ".",
            { order },
          )
        : answer(
            "cancelled",
            "Your order from " + order.restaurant.name + " has been cancelled.",
            { order: await call("cancel_order", { order_id: order.order_id }) },
          );
    }
  }
  if (
    /^(?:please )?(?:track|status|where is|where’s|kahan hai|cancel (?:my |the )?(?:last )?order)/.test(
      raw,
    )
  ) {
    let order;
    try {
      order = await call("track_order");
    } catch (e) {
      if (e.code !== "ORDER") throw e;
      return ask(
        "You haven’t placed an order yet. What would you like to eat?",
      );
    }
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
      "Your latest order, from " +
        order.restaurant.name +
        ", is " +
        order.status.replaceAll("_", " ").toLowerCase() +
        "." +
        (["DELIVERED", "CANCELLED"].includes(order.status)
          ? ""
          : " It was estimated at " +
            order.eta_minutes +
            " min from when you ordered."),
      { order },
    );
  }
  const cart = await call("view_cart");
  const labels = allergenQuestion(raw, { choices, cart, profile });
  if (labels) {
    if (choices) state.choices = choices;
    return answer(
      "details",
      labels +
        (cart.items.length && !choices
          ? " Say “review my cart” when you’re ready."
          : ""),
    );
  }
  const remark = aside(raw, { profile, cart });
  if (remark) {
    if (choices) state.choices = choices;
    return ask(remark);
  }
  const allowed = allowAgain(raw, state.filters, profile);
  if (allowed) {
    if (allowed.filters) state.filters = allowed.filters;
    return ask(allowed.text + " What would you like to eat?");
  }
  // "Yes, but make it 2" is an edit. It earns a new preview, never an order.
  const amended =
    /^(?:yes|yeah|haan|sure|ok|okay)[, ]+(?:(?:but|and|please|just|first|also)[, ]+)*((?:make it|add|order|remove|swap|replace|change|show|get me|i want|i(?:.d| would) like) .+)$/.exec(
      raw,
    )?.[1];
  if (amended && !/\b(?:yes|haan|confirm|place)\b/.test(amended)) {
    if (choices) state.choices = choices;
    return turn(amended, ctx);
  }
  // "The second one, but no dairy" picks from the list under a new limit.
  const picking =
    choices &&
    /^(.{3,40}?)(?:,? but |, )(?=(?:i.?m |i am |i have |no |without |avoid |nothing ))(.+)$/.exec(
      raw,
    );
  if (
    picking &&
    /^(?:option \d|take the)/.test(onList(picking[1], choices.items.length))
  ) {
    const { filters, unknownAllergy } = parse(raw, state.filters);
    if (!unknownAllergy) {
      state.filters = filters;
      state.choices = choices;
      return turn(picking[1], ctx);
    }
  }
  // "Also add the second one" still points at the last list.
  let pointed = raw;
  if (
    !choices &&
    state.shown &&
    /^(?:(?:and|also|please|can you) )*(?:add|get|order|take) |^also |\b(?:too|also|as well)$/.test(
      raw,
    )
  ) {
    const said = onList(
      raw.replace(/ ?\b(?:also|too|as well)\b/g, "").trim(),
      state.shown.items.length,
    );
    if (/^(?:option \d|take the)/.test(said)) {
      pointed = said;
      choices = { ...state.shown, revision: cart.revision };
      delete choices.replace;
    }
  }
  const edit = async (args) =>
    call("add_to_cart", { expected_revision: cart.revision, ...args });
  async function preview(c) {
    if (!c.items.length)
      return answer(
        "empty",
        "Your cart is empty. What would you like to eat?",
        nextStop(state.trip) && { prompts: ["Next order"] },
      );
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
    syncStop(state.trip, p);
    return review(p, false, position(state.trip));
  }
  if (/^(?:clear|empty|start over|reset)(?: (?:my |the )?cart)?$/.test(raw)) {
    await edit({ mode: "clear" });
    delete state.trip;
    resetContext(state);
    const avoid = state.filters.exclude_allergens;
    return answer(
      "empty",
      "Cart cleared. " +
        (avoid
          ? "I’m still leaving out " +
            avoid.join(" and ").replaceAll("_", " ") +
            " in this chat. "
          : "") +
        "What would you like next?",
    );
  }
  if (
    /^(?:checkout|check out|review(?: my cart)?|preview(?: order)?|(?:show |view )?(?:my )?cart|place (?:my |the )?order)$/.test(
      raw,
    )
  )
    return preview(cart);
  const repeat = raw.match(
    /^(?:(my usual|the usual|usual)|(my regular orders|(?:show |what are )?my favou?rites?)|reorder|order again|repeat(?: my last order)?)(?: (?:from|at) (.+))?$/,
  );
  // "The second one" after a list of regulars repeats that whole basket.
  const chosen =
    regulars && /^option (\d)$/.exec(onList(raw, regulars.length))?.[1];
  if (repeat || chosen) {
    const past = history();
    const here = past.filter((o) => o.restaurant.city === profile.city);
    const baskets = regularOrders(here, repeat?.[3]);
    const often = baskets.filter((b) => b.times > 1);
    let last;
    if (chosen)
      last = here.find((o) => o.order_id === regulars[Number(chosen) - 1]);
    else if (repeat[1] || repeat[2]) last = (often[0] ?? baskets[0])?.order;
    else last = usualOrder(here, { latest: true, venue: repeat[3] });
    if (!last) {
      if (repeat?.[3])
        return ask(
          "I don’t have an earlier order from there. Which dish should we start with?",
        );
      const away = regularOrders(past)[0]?.order;
      const love = ctx.memory?.preferences().dish;
      const lead = !ctx.ordered?.()
        ? "You don’t have a regular yet, because this is your first order with me."
        : away
          ? "Your regular comes from " +
            away.restaurant.city +
            ", and you’re ordering in " +
            profile.city +
            " now."
          : "You don’t have a regular I can repeat yet.";
      return answer(
        "clarify",
        lead +
          (love
            ? " You told me you like " + love + ". Shall we start there?"
            : " What are you craving? I can suggest something.") +
          (away ? "" : " I’ll remember what you order for next time."),
        {
          prompts: [
            ...(love ? ["Show me " + love] : []),
            "What should I eat right now?",
          ],
        },
      );
    }
    const list = (often.length ? often : baskets).slice(0, 3);
    if (repeat?.[2] && list.length > 1) {
      delete state.shown;
      state.regulars = list.map((b) => b.order.order_id);
      return answer(
        "clarify",
        (often.length
          ? "These are your regular orders."
          : "You haven’t repeated an order yet. These are your latest ones.") +
          "\n" +
          list
            .map(
              (b, i) =>
                i +
                1 +
                ". " +
                basketName(b.order) +
                " from " +
                b.order.restaurant.name +
                (often.length ? ", ordered " + b.times + " times" : ""),
            )
            .join("\n") +
          "\nWhich one should I order?",
        { prompts: list.map((b, i) => "Order the " + spots[i] + " one") },
      );
    }
    if (cart.items.length)
      return ask(
        "Your cart already has something in it. Order or clear it first, then I can repeat " +
          last.items.map((d) => d.name).join(" and ") +
          ".",
      );
    if (
      last.items.some(
        (d) => chatConflict(d, state.filters) || !compatible(d, profile),
      ) ||
      last.total > (state.filters?.max_price ?? Infinity)
    )
      return refuse("Your usual conflicts with this chat’s preferences.");
    const [main, ...rest] = last.items.map((d) => ({
      dish_id: d.id,
      quantity: d.quantity,
    }));
    const reply = await preview(
      await edit({ ...main, additional_items: rest }),
    );
    const { times } = baskets.find((b) => b.key === basketKey(last)) ?? {};
    if (reply.kind === "preview" && times)
      reply.text =
        (times > 1
          ? "Here’s your regular. You’ve ordered it " + times + " times. "
          : "You’ve ordered this once before. ") + reply.text;
    return reply;
  }
  // "One more" and "remove one" change the count, not the dish.
  const step = raw.match(/^(add|remove) (\d)(?: more)?$/);
  if (step && cart.items.length) {
    if (cart.items.length > 1)
      return answer("clarify", "Which item in your cart should I change?", {
        prompts: cart.items.map(
          (d) =>
            (step[1] === "add"
              ? "Add " + step[2] + " more "
              : "Remove " + step[2] + " ") + d.name.split(" (")[0],
        ),
      });
    return changeCount(
      cart.items[0],
      step[1] === "add" ? Number(step[2]) : -Number(step[2]),
    );
  }
  async function changeCount(item, by) {
    const quantity = Math.max(0, item.quantity + by);
    const limit = Math.min(
      profile.budget,
      state.filters?.max_price ?? Infinity,
    );
    if (by > 0 && cart.total + item.price * by > limit)
      return refuse(
        "That quantity would exceed your ₹" +
          limit +
          " limit. Your cart hasn’t changed.",
      );
    if (quantity > 99)
      return ask("How many portions would you like, from 1 to 99?");
    return preview(await edit({ dish_id: item.id, quantity, mode: "set" }));
  }
  const normalized = raw
    .normalize("NFKC")
    .replace(/[\u200B-\u200D\uFEFF]/g, "");
  const stop = boundary(normalized, profile);
  if (stop) {
    // A declined message can still carry a restriction, such as "yes but no
    // dairy". Keep it, or the next suggestion could break it.
    const before = state.filters ?? {};
    const { filters: heard } = parse(normalized, before);
    if (stop.kind !== "clarify") {
      state.filters = {
        ...before,
        exclude_allergens: heard.exclude_allergens,
        ...(heard.avoid && { avoid: heard.avoid }),
        ...(heard.standing && {
          standing: heard.standing,
          diet: heard.standing.diet ?? before.diet,
        }),
      };
      return stop;
    }
    const { min_spice, ...kept } = heard;
    // "Yes" with more heat is a request to change the dish, not a limit.
    state.filters = { ...before, ...kept };
    if (kept.max_spice != null) delete state.filters.min_spice;
    const added = kept.exclude_allergens.filter(
      (a) => !before.exclude_allergens?.includes(a),
    );
    const noted = [
      ...added.map((a) => "no " + a.replaceAll("_", " ")),
      ...(kept.avoid ?? [])
        .filter((a) => !before.avoid?.includes(a))
        .map((a) => "no " + a),
      ...(kept.diet !== (before.diet ?? "nonveg") ? [kept.diet + " only"] : []),
      ...(kept.max_price !== before.max_price
        ? ["₹" + kept.max_price + " at most"]
        : []),
      ...(kept.max_eta !== before.max_eta
        ? ["within " + kept.max_eta + " min"]
        : []),
      ...(kept.max_spice !== before.max_spice
        ? ["spice " + kept.max_spice + "/5 at most"]
        : []),
    ];
    if (!noted.length)
      return unverifiable.test(normalized)
        ? refuse(
            "I can’t verify that restriction from the menu. Nothing is ordered and your cart is unchanged.",
          )
        : stop;
    const clash = cart.items.filter((d) => chatConflict(d, state.filters));
    return answer(
      "clarify",
      "Nothing is ordered yet. I’ll keep to " +
        noted.join(", ") +
        " in this chat. " +
        (clash.length
          ? clash.map((d) => d.name).join(" and ") +
            (clash.length > 1 ? " don’t" : " doesn’t") +
            " fit that. Swap or clear it to continue."
          : cart.total > (kept.max_price ?? Infinity)
            ? "Your cart is ₹" + cart.total + ". What should I change?"
            : cart.items.length
              ? "Say “review my cart” for a new preview."
              : "What would you like to eat?"),
      clash.length === 1 && { prompts: swaps },
    );
  }
  const picked =
    choices?.revision === cart.revision &&
    !choices.replace &&
    several(raw, choices.items.length);
  if (picked?.length > 1) {
    const dishes = picked.map((i) => choices.items[i]);
    const n = choices.quantity;
    if ([...dishes, ...cart.items].some((d) => chatConflict(d, state.filters)))
      return refuse(
        "One of those conflicts with the updated limits. Your cart is unchanged.",
      );
    // The cart takes one restaurant's dishes. The others wait as linked orders.
    const home = cart.restaurant?.id ?? dishes[0].restaurant_id;
    const here = dishes.filter((d) => d.restaurant_id === home);
    const later = dishes.filter((d) => d.restaurant_id !== home);
    const cost = dishes.reduce((sum, d) => sum + d.price * n, 0);
    const now = here.reduce((sum, d) => sum + d.price * n, cart.total);
    if (
      now > profile.budget ||
      cart.total + cost > (state.filters?.max_price ?? Infinity)
    )
      return refuse(
        "Together that’s ₹" +
          (cart.total + cost) +
          ", over your ₹" +
          Math.min(profile.budget, state.filters?.max_price ?? Infinity) +
          " limit. Your cart is unchanged.",
      );
    let current = cart;
    if (here.length) {
      const [main, ...rest] = here.map((d) => ({ dish_id: d.id, quantity: n }));
      current = await edit({ ...main, additional_items: rest });
    }
    let reply = await preview(current);
    for (const d of later) {
      const next = await queue(current, d, n);
      if (next.kind === "refuse") return next;
      reply = next;
    }
    return reply;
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
    const amount = portionsOf(raw, choices.items.length);
    const next = followUp(
      amount?.said ?? onList(pointed, choices.items.length),
      amount ? { ...choices, quantity: amount.quantity } : choices,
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
      if (
        cart.restaurant &&
        next.dish.restaurant_id !== cart.restaurant.id &&
        !choices.replace
      )
        return queue(cart, next.dish, next.quantity);
      return preview(
        await edit({ dish_id: next.dish.id, quantity: next.quantity }),
      );
    }
    if (next) {
      if (!next.stale) state.choices = choices;
      return next;
    }
  }
  if (
    choices?.request &&
    !parse(raw).query &&
    /^(?:(?:show|give|got) (?:me )?)?(?:some |any )?(?:more|more options|more dishes|others?|other (?:options|dishes|ones)|(?:something|anything) else|different (?:options|dishes|ones)|what else)$|\b(?:something|anything) else$|\b(?:(?:none|not) (?:of )?(?:these|those|them|this)|(?:don.t|do not) like (?:any|these|those|them))\b/.test(
      raw,
    )
  ) {
    const reply = await turn(choices.request, {
      ...ctx,
      seen: choices.seen,
    });
    if (reply.kind === "options") return reply;
    state.choices = choices;
    return ask(
      "That’s everything that fits. Pick one of the dishes above, or tell me what to change.",
    );
  }
  const venue = venues && venueNamed(raw, venues);
  if (venue) return turn("show menu from " + venue.toLowerCase(), ctx);
  if (/^(?:hello|hi|hey|namaste|help|what can you do)(?: genie)?$/.test(raw)) {
    const usual = usualOrder(
      history().filter((o) => o.restaurant.city === profile.city),
    );
    if (usual && !/help|what/.test(raw))
      return answer(
        "clarify",
        "Welcome back. Would you like your usual " +
          usual.items.map((d) => d.name.split(" (")[0]).join(" and ") +
          " from " +
          usual.restaurant.name +
          ", or something new?",
        { prompts: ["My usual", "Suggest something for me"] },
      );
    return ask(
      "I can find dishes in " +
        profile.city +
        " and compare prices and delivery times" +
        within(Math.min(profile.budget, state.filters?.max_price ?? Infinity)) +
        ". What are you craving?",
    );
  }
  if (
    /^(?:who|what|which|what model|which model|what ai) are you$|^are you (?:a |an )?(?:bot|robot|human|real|ai|person)\b|^what(?:'|’)?s your name$|^introduce yourself$/.test(
      raw,
    )
  )
    return ask(
      "I’m Genie, Twiggy’s ordering assistant. I find dishes that fit you, and I only order after you say yes. What would you like to eat?",
    );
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

  delete state.miss;
  if (
    /\b(?:difference between|compare|vs\.?|versus|which (?:is|one is) \w+er)\b/.test(
      s,
    )
  ) {
    const wanted = [
      ...new Set(
        s
          .split(/\s+(?:and|or|vs\.?|versus|with|to)\s+|,\s*/)
          .map((part) => parse(part).query)
          .filter(Boolean),
      ),
    ];
    const unknown = unlistedDish(s);
    if (unknown)
      return ask(
        "No menu here lists " +
          unknown +
          ", so I can’t compare it. Which other dish should I check?",
      );
    if (wanted.length === 2 || wanted.length === 3) {
      const reply = await compareDishes(wanted, { filters, cart, call, state });
      if (reply) return reply;
    }
  }
  if (
    /\b(?:restaurants|places|venues|kitchens|eateries)\b|\b(?:which|best|top(?:[- ]rated)?|nearest|closest|cheapest|fastest|quickest|highest[- ]rated|good) (?:restaurant|place)\b|\b(?:recommend|suggest|is there) (?:me )?(?:a|an|any|some) (?:\w+ )?(?:restaurant|place)\b|^where (?:can|do|should|could) i (?:get|find|eat|have|order)\b/.test(
      s,
    ) &&
    (!/\b(?:order|add|swap|replace|remove|same|both|friends?)\b/.test(s) ||
      /\b(?:which|what) (?:is|are) the (?:best|top|nearest|closest|cheapest|good)\b|^where /.test(
        s,
      ))
  ) {
    const found = await call("search_restaurants", {
      ...filters,
      query: literalQuery,
      cuisine,
      min_rating: rating,
    });
    const list = listVenues(found.restaurants, {
      s,
      city: profile.city,
      subject: literalQuery ?? cuisine,
    });
    if (list) {
      state.venues = list.names;
      return answer("details", list.text, { prompts: list.prompts });
    }
    // Say why nothing matches, then still answer the question about places.
    if (literalQuery || cuisine) {
      const reason = diagnose({
        profile,
        query: literalQuery,
        cuisine,
        rating,
        filters,
        count: 1,
        available: cap - cart.total,
        cap,
      });
      const { restaurants } = await call("search_restaurants", {
        ...filters,
        min_rating: rating,
      });
      const others = listVenues(restaurants, { s, city: profile.city });
      if (others) {
        state.venues = others.names;
        return answer("details", reason + "\n" + others.text, {
          prompts: others.prompts,
        });
      }
    }
  }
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
    undecided.test(s) ||
    /^(?:could you tell|how spicy|how hot|what allergens|is that|is this|tell me|can you tell|would you|do you have|is there|what about|how about|what is|what's|are there|can you show|can you find|could you suggest|which|does |is (?:it|the) )/.test(
      s,
    ) ||
    /(?:do not|don't|don’t) (?:order|buy|add)|just looking|only browsing|how much|can you tell|what if|compare/.test(
      s,
    );
  const separate =
    !context.past &&
    !/\b(?:vs|versus|compare|between|pair|swap|replace|remove|change|instead|make it|how much|cost|what if)\b/.test(
      s,
    ) &&
    separateOrders(raw.replace(/\bor\b/g, "and"));
  if (separate && /\bor\b/.test(s))
    return ask("Which of those should I look up first?");
  // Limits and exclusions from the whole message are already in the filters.
  if (separate) return link(separate, cart, filters);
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
    const wants = splitWants(raw);
    if (wants.length > 1 && !restaurant) return link(wants, cart, filters);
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
  if (removing && !cart.items.length)
    return ask("Your cart is already empty. What would you like to eat?");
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
    return changeCount(current, Number(some[2]));
  if (removing && some) return changeCount(current, -Number(some[1]));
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
    !/lunch|dinner|breakfast|snack|spicy|spice|no heat|meal|food|dessert|surprise|recommend|something (?:mild|light)|kuch|khana|hungry for|for \d+ people|cheap|fastest|best rated/.test(
      s,
    )
  )
    return answer(
      "clarify",
      "What are you in the mood for — a dish, a cuisine, or a spice level?",
      { lost: true },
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
  const priority =
    /cheapest|\bcheap\b|affordable|lowest price|sabse sasta|\bbroke\b/.test(raw)
      ? "cheapest"
      : /fastest|quickest|\bquickly\b|\basap\b|urgent|as soon as possible|sabse jaldi/.test(
            raw,
          ) ||
          (context.occasion === "short break" &&
            (!plan || plan.priority === "any"))
        ? "fastest"
        : /highest rated|best rated|top[- ]rated/.test(raw)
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
  // Nothing by that name in the cart's kitchen means a separate order.
  const elsewhere =
    !changing &&
    !targetRestaurant &&
    remaining.length > 0 &&
    (query
      ? !sells(cart.restaurant.id, query)
      : !!targetCuisine &&
        !indian &&
        targetCuisine !== cart.restaurant.cuisine.toLowerCase());
  if (elsewhere && !browsing) {
    const wants = splitWants(raw).filter((w) => w.query || w.cuisine);
    if (wants.length) return link(wants, cart, filters);
  }
  const local = remaining.length && !elsewhere ? cart.restaurant?.id : null;
  const candidates = restaurants.filter((r) => !local || r.id === local);
  candidates.sort(
    (a, b) =>
      b.best_match.rating - a.best_match.rating ||
      a.best_match.eta_minutes - b.best_match.eta_minutes,
  );
  // A swap stays close to what the diner had. Dessert never replaces a main dish.
  if (changing && !query && !targetCuisine) {
    const near = (r) =>
      Number(r.id === cart.restaurant.id) * 2 +
      Number(r.cuisine === cart.restaurant.cuisine);
    candidates.sort(
      (a, b) =>
        near(b) - near(a) ||
        Number(a.cuisine === "Desserts") - Number(b.cuisine === "Desserts"),
    );
  }
  const signals = browsing ? (ctx.memory?.signals() ?? {}) : {};
  const prefs = signals.prefs ?? {};
  if (personal || asked || timing?.automatic) signals.weather = live;
  const meal =
    browsing && !targetRestaurant && !query ? timing?.meal : undefined;
  const rerank =
    browsing &&
    (meal ||
      context.goals.length ||
      priority ||
      personal ||
      signals.favourites?.size ||
      /\bspiciest\b/.test(s) ||
      Object.values(prefs).some(Boolean));
  const pool = [];
  const ordered = [];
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
    // "The cheapest dosa" means the cheapest in the city.
    if (priority && !changing) ordered.push(...matches);
    else return order(dish);
  }
  if (ordered.length) return order(rankSuggestions(ordered, {}, priority)[0]);
  async function order(dish) {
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

const repeatable = (orders, venue) =>
  orders.filter(
    (o) =>
      o.status !== "CANCELLED" &&
      !o.group_id &&
      o.items.length <= 5 &&
      (!venue ||
        o.restaurant.name
          .toLowerCase()
          .startsWith(venue.replace(/(?:'|’)s$/, ""))),
  );
// Each different basket once, most repeated first, with its latest order.
function regularOrders(orders, venue) {
  const baskets = new Map();
  for (const order of repeatable(orders, venue)) {
    const key = basketKey(order);
    const seen = baskets.get(key);
    if (seen) seen.times++;
    else baskets.set(key, { key, order, times: 1 });
  }
  return [...baskets.values()].sort((a, b) => b.times - a.times);
}
// The order this diner repeats most, or the latest one on a tie.
function usualOrder(orders, { latest = false, venue } = {}) {
  const eligible = repeatable(orders, venue);
  if (latest) return eligible[0];
  return regularOrders(eligible)[0]?.order;
}
const spots = ["first", "second", "third"];
const basketKey = (o) =>
  o.items
    .map((d) => d.id)
    .sort()
    .join();
const basketName = (o) =>
  o.items
    .map(
      (d) => (d.quantity > 1 ? d.quantity + " " : "") + d.name.split(" (")[0],
    )
    .join(" and ");

// Put one listing of each dish side by side, using menu facts only.
async function compareDishes(wanted, { filters, cart, call, state }) {
  const items = [];
  for (const query of wanted) {
    const { restaurants } = await call("search_restaurants", {
      ...filters,
      query,
      include_dishes: true,
    });
    const [best] = restaurants
      .flatMap((r) =>
        r.matching_dishes
          .filter((d) => d.name.toLowerCase().includes(query))
          .map((d) => ({ ...d, venue: r.name, cuisine: r.cuisine })),
      )
      .sort((a, b) => b.rating - a.rating || a.price - b.price);
    if (best && !items.some((d) => d.id === best.id)) items.push(best);
  }
  if (items.length < 2) return;
  state.choices = { revision: cart.revision, items, quantity: 1 };
  return answer(
    "options",
    "Here is the best rated listing of each that fits your preferences.\n" +
      items
        .map(
          (d, i) =>
            i +
            1 +
            ". " +
            [
              d.name,
              d.venue,
              "₹" + d.price,
              d.eta_minutes + " min",
              "spice " + d.spice_level + "/5",
              "★ " + d.rating,
            ].join(" · "),
        )
        .join("\n") +
      "\nWhich option would you like?",
    {
      cardLead:
        "Here is the best rated listing of each that fits your preferences.",
      grounded: true,
      options: items.map((d) => d.name),
    },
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
