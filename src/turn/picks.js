import { extractGoals } from "../goals.js";
import { exploreTurn, chatConflict } from "../explore.js";
import { followUp, onList, portionsOf, several } from "../choices.js";
import { parse } from "../intent.js";
import { compatible } from "../catalog.js";
import { queue, edit, preview } from "./basket.js";
import { ask, refuse } from "./replies.js";

// Handle a dish or menu opened in Explore.
export async function fromExplore(t) {
  const { ctx, state, call } = t;
  if (ctx.explore) {
    delete state.miss;
    delete state.discovery;
    delete state.party;
    const cart = await call("view_cart");
    return exploreTurn(ctx, cart, async (dish) =>
      cart.restaurant && cart.restaurant.id !== dish.restaurant_id
        ? queue(t, cart, dish, 1)
        : preview(
            t,
            await call("add_to_cart", {
              dish_id: dish.id,
              expected_revision: cart.revision,
            }),
          ),
    );
  }
}

// Let “also add the second one” use the list shown before.
export function pointBack(t) {
  const { state, raw, cart } = t;
  let { choices } = t;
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
  Object.assign(t, { choices, pointed });
}

// Add several dishes from the last list.
export async function pickSeveral(t) {
  const { state, profile, raw, choices, cart } = t;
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
      current = await edit(t, { ...main, additional_items: rest });
    }
    let reply = await preview(t, current);
    for (const d of later) {
      const next = await queue(t, current, d, n);
      if (next.kind === "refuse") return next;
      reply = next;
    }
    return reply;
  }
}

// Add both dishes suggested for two diners.
export async function pickPair(t) {
  const { state, profile, raw, pair, cart } = t;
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
      t,
      await edit(t, {
        dish_id: a.id,
        additional_items: [{ dish_id: b.id, quantity: 1 }],
      }),
    );
  }
}

// Add one dish from the last list, or answer a question about it.
export async function pickOne(t) {
  const { state, profile, raw, choices, cart, pointed, normalized } = t;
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
        return queue(t, cart, next.dish, next.quantity);
      return preview(
        t,
        await edit(t, { dish_id: next.dish.id, quantity: next.quantity }),
      );
    }
    if (next) {
      if (!next.stale) state.choices = choices;
      return next;
    }
  }
  Object.assign(t, { parsedGoals });
}

// Show different dishes for the same request.
export async function showMore(t) {
  const { state, raw, choices } = t;
  if (
    choices?.request &&
    !parse(raw).query &&
    /^(?:(?:show|give|got) (?:me )?)?(?:some |any )?(?:more|more options|more dishes|others?|other (?:options|dishes|ones)|(?:something|anything) else|different (?:options|dishes|ones)|what else)$|\b(?:something|anything) else$|\b(?:(?:none|not) (?:of )?(?:these|those|them|this)|(?:don.t|do not) like (?:any|these|those|them))\b/.test(
      raw,
    )
  ) {
    const reply = await t.again(choices.request, {
      seen: choices.seen,
    });
    if (reply.kind === "options") return reply;
    state.choices = choices;
    return ask(
      "That’s everything that fits. Pick one of the dishes above, or tell me what to change.",
    );
  }
}
