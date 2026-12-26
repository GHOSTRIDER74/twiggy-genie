import { expandVenue, parse, settle } from "./intent.js";
import { Problem } from "./catalog.js";
import { agreed, plainly, unlistedDish } from "./phrases.js";
import {
  guarded,
  inCrisis,
  limitsOf,
  noted,
  support,
  timeless,
  unlabelled,
} from "./guard.js";
import { tripView } from "./trip.js";
import { aboutTaste, answerAside, greet } from "./turn/talk.js";
import {
  takePending,
  approve,
  acknowledge,
  skipOrder,
} from "./turn/approve.js";
import { holdUnverified, heedLimits } from "./turn/limits.js";
import {
  fromExplore,
  pointBack,
  pickSeveral,
  pickPair,
  pickOne,
  showMore,
} from "./turn/picks.js";
import { trackJoined, trackNamed, trackLatest } from "./turn/orders.js";
import {
  readCart,
  amend,
  reviewCart,
  stepCount,
  describeCart,
} from "./turn/cart.js";
import { repeatOrder } from "./turn/repeat.js";
import { openVenue, compare, findPlaces, pairUp } from "./turn/places.js";
import {
  readRequest,
  checkRequest,
  readContext,
  describeSearch,
  quote,
} from "./turn/request.js";
import { splitRequest, orderTogether } from "./turn/several.js";
import { refineList, readMood, askModel } from "./turn/mood.js";
import {
  chooseTarget,
  chooseItem,
  settleSpice,
  removeItem,
  setCount,
  limitSwap,
} from "./turn/target.js";
import { search, chooseKitchens, orderBest } from "./turn/search.js";
import { rank, suggest, explainMiss } from "./turn/results.js";
import { answer, ask } from "./turn/replies.js";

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
  else if (clear && (state.preview || state.offered)) request = "yes";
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

// The order matters. A step answers the message, or notes what it learned on `t`
// and leaves the message to the next one. Nothing after `approve` can place an order.
const steps = [
  aboutTaste,
  takePending,
  holdUnverified,
  fromExplore,
  approve,
  acknowledge,
  skipOrder,
  trackJoined,
  trackNamed,
  trackLatest,
  readCart,
  answerAside,
  amend,
  pointBack,
  reviewCart,
  repeatOrder,
  stepCount,
  heedLimits,
  pickSeveral,
  pickPair,
  pickOne,
  showMore,
  openVenue,
  greet,
  describeCart,
  readRequest,
  checkRequest,
  readContext,
  compare,
  findPlaces,
  pairUp,
  describeSearch,
  quote,
  splitRequest,
  orderTogether,
  refineList,
  readMood,
  askModel,
  chooseTarget,
  chooseItem,
  settleSpice,
  removeItem,
  setCount,
  limitSwap,
  search,
  chooseKitchens,
  orderBest,
  rank,
  suggest,
  explainMiss,
];
async function turn(text, ctx) {
  const { state, call, profile, history } = ctx;
  const raw = expandVenue(
    text
      .toLowerCase()
      .trim()
      .replace(/[.!?]+$/, ""),
    profile.city,
  );

  const t = {
    text,
    ctx,
    raw,
    state,
    call,
    profile,
    history,
    again: (said, extra) => turn(said, { ...ctx, ...extra }),
  };
  for (const step of steps) {
    const reply = await step(t);
    if (reply) return reply;
  }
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
