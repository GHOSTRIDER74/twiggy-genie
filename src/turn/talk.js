import { within } from "../catalog.js";
import { allergenQuestion, allowAgain, aside } from "../guard.js";
import { usualOrder } from "./repeat.js";
import { answer, ask } from "./replies.js";

// Answer questions about the spice limit and saved tastes.
export function aboutTaste(t) {
  const { ctx, state, profile, raw } = t;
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
}

// Answer allergen questions and side remarks.
export function answerAside(t) {
  const { state, profile, raw, choices, cart } = t;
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
}

// Greet the diner and say what Genie does.
export function greet(t) {
  const { state, profile, history, raw } = t;
  if (/^(?:hello|hi|hey|namaste|help|what can you do)(?: genie)?$/.test(raw)) {
    const usual = usualOrder(
      history().filter((o) => o.restaurant.city === profile.city),
    );
    if (usual && !/help|what/.test(raw)) {
      state.offered = true;
      return answer(
        "clarify",
        "Welcome back. Would you like your usual " +
          usual.items.map((d) => d.name.split(" (")[0]).join(" and ") +
          " from " +
          usual.restaurant.name +
          ", or something new?",
        { prompts: ["My usual", "Suggest something for me"] },
      );
    }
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
}
