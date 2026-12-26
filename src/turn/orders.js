import { answer, ask, refuse } from "./replies.js";

// Follow a group order that somebody else hosts.
export function trackJoined(t) {
  const { ctx, history, raw } = t;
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
  Object.assign(t, { reference, joined });
}

// Track or cancel an order by its restaurant.
export async function trackNamed(t) {
  const { call, history, reference, joined } = t;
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
}

// Track or cancel the latest order.
export async function trackLatest(t) {
  const { call, raw } = t;
  if (
    /^(?:can|could|may) (?:i|we) (?:still )?cancel (?:my|the|this) order$/.test(
      raw,
    )
  )
    return answer(
      "details",
      "You can cancel an order until the kitchen starts on it. Say “cancel my order” to cancel your latest one.",
    );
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
}
