// Resolve references only against the last displayed options, with their original numbering.
const metrics = {
  eta_minutes: ["fastest delivery", "slowest delivery"],
  spice_level: ["lowest spice level", "highest spice level"],
  rating: ["lowest rating", "highest rating"],
  price: ["lowest price", "highest price"],
};
const ordinal = "(first|second|third|1|2|3|pehla|doosra|teesra)";
const indexOf = (word) =>
  ({ first: 0, second: 1, third: 2, pehla: 0, doosra: 1, teesra: 2 })[word] ??
  Number(word) - 1;
const prefix =
  "(?:(?:pick|choose|take|add|order|get me|go with|i’ll take|i'll take|the|option) )*";
const pick = new RegExp(
  "^" + prefix + ordinal + "(?: one| option)?(?: please| wala)?$",
);
const details = new RegExp(
  "^(?:tell me (?:more )?about|what about|how about|details (?:for|of)|how spicy is|what is in|what's in|how much is) (?:the |option )?" +
    ordinal +
    "(?: one| option)?$",
);
const relative =
  /^(?:(?:i(?:'|’)ll take|take|pick|choose|add|order|get me|go with) (?:the )?|(?:the )?(?=.* (?:one|option|wala)\b))(fastest|quickest|cheapest|mildest|spiciest|highest rated|best rated|sabse sasta|sabse jaldi)(?: one| option| wala)?(?: please)?$/;
function rank(items, raw) {
  const metric = /quick|fast|soon|time|arriv|jaldi|delivery|slow/.test(raw)
    ? "eta_minutes"
    : /spic|mild|heat|teekha|tikha/.test(raw)
      ? "spice_level"
      : /rating|rated|review/.test(raw)
        ? "rating"
        : "price";
  const high =
    metric === "rating"
      ? !/lowest|worst/.test(raw)
      : /spiciest|most spicy|most expensive|highest price|slowest|sabse (?:teekha|tikha)/.test(
          raw,
        );
  const scores = items.map((d) => d[metric]);
  const target = (high ? Math.max : Math.min)(...scores);
  return {
    criterion: metrics[metric][Number(high)],
    winners: scores.flatMap((score, i) => (score === target ? [i] : [])),
  };
}

export function followUp(raw, choices, cart, cap) {
  const { items, quantity } = choices;
  const options = items.map((d) => d.name);
  const clarify = (text) => ({ kind: "clarify", text, options });
  const selection = raw.match(pick);
  const aboutOne =
    /^(?:is it spicy|how spicy is (?:it|that(?: one)?)|what allergens does it have|how much is (?:it|that)|tell me more|what(?:'s| is) in it)$/.test(
      raw,
    );
  if (aboutOne && items.length > 1 && choices.focus?.length !== 1)
    return clarify("Which option number should I check?");
  const detail = aboutOne
    ? [raw, String((choices.focus?.[0] ?? 0) + 1)]
    : raw.match(details);
  const ranked = raw.match(relative);
  const refer =
    /^(?:(?:i'll take|i’ll take|take|pick|choose|add|order|get me|go with) )?(?:that one|that option|it|that|wahi|wahi wala)(?: please)?$/.test(
      raw,
    );
  const comparing =
    /^(?:which|what|compare|how do|tell me|is the|why|kaunsa|kaun sa|sabse)\b/.test(
      raw,
    ) &&
    !/allerg|without|avoid|free\b|no |under|budget|instead|replace/.test(raw) &&
    /fast|cheap|price|cost|expensive|quick|soon|arriv|time|delivery|slow|spic|mild|heat|rat(?:ed|ing)|reviews?|jaldi|sasta|teekha|tikha|^compare\b/.test(
      raw,
    );
  const portions = raw.match(
    /^(?:how much (?:for|would)|what would|can i afford) (one|two|three|four|five|\d+) (?:of )?(?:the |option )?(first|second|third|1|2|3)(?: one| option)?(?: cost)?$/,
  );
  if (!selection && !detail && !ranked && !refer && !comparing && !portions)
    return;
  if (cart.revision !== choices.revision)
    return {
      kind: "clarify",
      text: "Your cart changed. Which dish should I look up again?",
      stale: true,
    };
  const summary = (i) => {
    const d = items[i];
    return (
      "Option " +
      (i + 1) +
      " · " +
      d.name +
      " · ₹" +
      d.price * quantity +
      " · " +
      d.eta_minutes +
      " min · spice " +
      d.spice_level +
      "/5 · ★ " +
      d.rating
    );
  };
  if (detail || portions) {
    const i = indexOf(detail?.[1] ?? portions[2]),
      d = items[i];
    if (!d) return clarify("Which of the listed options did you mean?");
    choices.focus = [i];
    delete choices.quotedQuantity;
    if (portions) {
      const n =
        { one: 1, two: 2, three: 3, four: 4, five: 5 }[portions[1]] ??
        Number(portions[1]);
      if (n < 1 || n > 99)
        return clarify("How many portions would you like, from 1 to 99?");
      const cost = d.price * n;
      choices.quotedQuantity = n;
      return {
        kind: "quote",
        text:
          n +
          " × " +
          d.name +
          " costs ₹" +
          cost +
          ". " +
          (cart.total + cost > cap
            ? "That would exceed your ₹" + cap + " limit. "
            : "") +
          "Your cart is unchanged.",
        options,
      };
    }
    return {
      kind: "details",
      text:
        summary(i) +
        "\nThe menu lists these allergens — " +
        (d.allergens.join(", ") || "none listed") +
        ". The menu cannot verify cross-contact.",
      options,
    };
  }
  if (comparing) {
    const { criterion, winners } = rank(items, raw);
    delete choices.quotedQuantity;
    choices.focus = winners;
    const tied = winners.length > 1,
      all = tied && winners.length === items.length;
    const comparison = {
      criterion,
      tied,
      names: all ? ["all the options"] : winners.map((i) => items[i].name),
    };
    const headline = all
      ? "All options tie for " + criterion + "."
      : winners.map((i) => "Option " + (i + 1)).join(" and ") +
        (tied ? " tie for " : " has the ") +
        criterion +
        ".";
    return {
      kind: "compare",
      text:
        headline +
        "\n" +
        items.map((_, i) => summary(i)).join("\n") +
        "\nWhich one would you like?",
      comparison,
      options,
    };
  }
  const indices = selection
    ? [indexOf(selection[1])]
    : ranked
      ? rank(items, ranked[1]).winners
      : (choices.focus ?? items.map((_, i) => i));
  if (!ranked && indices.length !== 1)
    return clarify("Which option number would you like?");
  const dish = items[indices[0]];
  if (!dish) return clarify("Which of the listed options did you mean?");
  const count = refer ? (choices.quotedQuantity ?? quantity) : quantity;
  if (cart.total + dish.price * count > cap)
    return {
      kind: "refuse",
      text:
        "That would exceed your ₹" + cap + " limit. Your cart is unchanged.",
    };
  return { dish, quantity: count };
}
