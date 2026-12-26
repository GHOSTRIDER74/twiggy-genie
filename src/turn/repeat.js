import { chatConflict } from "../explore.js";
import { onList } from "../choices.js";
import { compatible } from "../catalog.js";
import { edit, preview } from "./basket.js";
import { answer, ask, refuse } from "./replies.js";

// Order a usual, a favourite or the last basket again.
export async function repeatOrder(t) {
  const { ctx, state, profile, history, raw, regulars, cart } = t;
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
      t,
      await edit(t, { ...main, additional_items: rest }),
    );
    const { times } = baskets.find((b) => b.key === basketKey(last)) ?? {};
    if (reply.kind === "preview" && times)
      reply.text =
        (times > 1
          ? "Here’s your regular. You’ve ordered it " + times + " times. "
          : "You’ve ordered this once before. ") + reply.text;
    return reply;
  }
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
export function usualOrder(orders, { latest = false, venue } = {}) {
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
