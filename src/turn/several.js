import { chatConflict } from "../explore.js";
import { parse, separateOrders, splitWants } from "../intent.js";
import { within } from "../catalog.js";
import { undecided } from "../guard.js";
import { link, edit, preview } from "./basket.js";
import { ask, refuse } from "./replies.js";

// Plan linked orders when one message names several foods.
export function splitRequest(t) {
  const { raw, cart, s, filters, context } = t;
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
  if (separate) return link(t, separate, cart, filters);
  Object.assign(t, { exploring });
}

// Order several foods from one restaurant that sells them all.
export async function orderTogether(t) {
  const {
    call,
    raw,
    cart,
    s,
    filters,
    rating,
    restaurant,
    cap,
    discoveryOnly,
    exploring,
  } = t;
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
      return preview(t, await edit(t, { ...main, additional_items: rest }));
    }
    const wants = splitWants(raw);
    if (wants.length > 1 && !restaurant) return link(t, wants, cart, filters);
    return refuse(
      "I couldn't find all of those items at one open restaurant" +
        within(cap) +
        ". Your cart is unchanged.",
    );
  }
}
