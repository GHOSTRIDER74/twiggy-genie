import { boundary } from "../dialogue.js";
import { unknownNutrition } from "../goals.js";
import { chatConflict } from "../explore.js";
import { parse } from "../intent.js";
import { swaps, unverifiable, answer, refuse } from "./replies.js";

// Keep ordering paused while a nutrition target can’t be checked.
export function holdUnverified(t) {
  const { ctx, state, raw } = t;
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
}

// Stop at a refusal, a condition or a restriction, and keep what it rules out.
export function heedLimits(t) {
  const { state, profile, raw, cart } = t;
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
  Object.assign(t, { normalized });
}
