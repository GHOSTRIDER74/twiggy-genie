import { resetContext } from "../dialogue.js";
import { onList } from "../choices.js";
import { parse } from "../intent.js";
import { edit, preview, changeCount } from "./basket.js";
import { answer, ask } from "./replies.js";

// Read the cart. Every later step works from this copy and its revision.
export async function readCart(t) {
  const { call } = t;
  const cart = await call("view_cart");
  Object.assign(t, { cart });
}

// Read an edit or a new limit that follows a “yes” or a pick.
export function amend(t) {
  const { state, raw, choices } = t;
  // "Yes, but make it 2" is an edit. It earns a new preview, never an order.
  const amended =
    /^(?:yes|yeah|haan|sure|ok|okay)[, ]+(?:(?:please[, ]+)?(?:(?:place|confirm) (?:it|(?:the |my )?order)|order it)[, ]+(?=but|and))?(?:(?:but|and|please|just|first|also)[, ]+)*((?:make it|add|order|remove|swap|replace|change|show|get me|i want|i(?:.d| would) like) .+)$/.exec(
      raw,
    )?.[1];
  if (amended && !/\b(?:yes|haan|confirm|place)\b/.test(amended)) {
    if (choices) state.choices = choices;
    return t.again(amended);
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
      return t.again(picking[1]);
    }
  }
}

// Clear the cart or preview it.
export async function reviewCart(t) {
  const { state, raw, cart } = t;
  if (/^(?:clear|empty|start over|reset)(?: (?:my |the )?cart)?$/.test(raw)) {
    await edit(t, { mode: "clear" });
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
    return preview(t, cart);
}

// Change a count by some portions.
export function stepCount(t) {
  const { raw, cart } = t;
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
      t,
      cart.items[0],
      step[1] === "add" ? Number(step[2]) : -Number(step[2]),
    );
  }
}

// Answer a question about the current cart.
export function describeCart(t) {
  const { raw, cart } = t;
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
}
