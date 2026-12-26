import { resetContext } from "../dialogue.js";
import { nextStop, queuedStop, spent, stopFor } from "../trip.js";
import { advance, preview } from "./basket.js";
import { answer, ask, refuse, review } from "./replies.js";

// Take the last list and preview out of the chat. A step that still needs one puts it back, so nothing old can be approved.
export function takePending(t) {
  const { state } = t;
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
  const offered = state.offered;
  delete state.offered;
  Object.assign(t, { choices, venues, regulars, pair, previous, offered });
}

// Place the order. Only a plain “yes” to a preview gets this far.
export async function approve(t) {
  const { state, call, raw, choices, previous, offered } = t;
  if (
    /^(?:yes|yes please|yeah|yep|yup|sure|go ahead|yes,? go ahead|confirm|yes,? (?:confirm|do it|order(?: it| now)?)|yes,? place (?:it|the order|them|both|all)|yes(?: to)? (?:both|all)|place (?:it|both|them all)|haan|ha|hanji|haan ji)$/.test(
      raw,
    )
  ) {
    if (!previous) {
      // "Yes" to "would you like your usual?" earns a preview, not an order.
      if (offered) return t.again("my usual");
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
        return await advance(t, lead, { order });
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
}

// Answer “ok”, “thanks” and “no” without spending money.
export function acknowledge(t) {
  const { state, raw, choices, previous, history } = t;
  // The order on screen is the one meant, not one that is already on its way.
  if (previous && /^cancel (?:my|the) order$/.test(raw))
    return answer(
      "paused",
      "I’ve stopped checkout, so this one isn’t ordered. Your cart is unchanged." +
        (history().some((o) => ["PLACED", "ACCEPTED"].includes(o.status))
          ? " To cancel the order you already placed, say “cancel my order” again."
          : ""),
    );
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
}

// Drop or skip one of several linked orders.
export async function skipOrder(t) {
  const { state, call, raw } = t;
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
    if (current.items.length && !skipping) return preview(t, current);
    if (current.items.length)
      await call("add_to_cart", {
        mode: "clear",
        expected_revision: current.revision,
      });
    const stop = state.trip.stops.find((s) => s.status === "now");
    if (stop) stop.status = "skipped";
    return advance(
      t,
      stop?.restaurant
        ? "Skipped " + stop.restaurant + "."
        : "On to the next order.",
    );
  }
}
