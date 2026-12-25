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
// People point at the list in many ways: "the lowest cost option there", "number
// two from those", "the last dish". Reduce them to the wording handled below.
const superlatives = [
  [
    "cheapest",
    /(?:sabse sast[ai]|cheap(?:est|er)|(?:lowest|lower|least|less)[- ](?:cost|costly|priced?|expensive)|(?:most |more )?affordable|budget)/,
  ],
  [
    "most expensive",
    /(?:(?:most|more) (?:expensive|costly)|costliest|priciest|(?:highest|higher)[- ](?:cost|priced?))/,
  ],
  [
    "fastest",
    /(?:sabse jaldi|(?:fast|quick|soon)(?:est|er)|(?:shortest|lowest|least) (?:delivery |waiting )?(?:time|eta|wait))/,
  ],
  ["slowest", /slow(?:est|er)/],
  [
    "mildest",
    /(?:mild(?:est|er)|(?:least|less) (?:spicy|hot)|lowest (?:spice|heat)(?: level)?)/,
  ],
  [
    "spiciest",
    /(?:sabse (?:teekha|tikha)|spic(?:iest|ier)|hott(?:est|er)|(?:most|more) spicy|highest (?:spice|heat)(?: level)?)/,
  ],
  [
    "best rated",
    /(?:(?:best|highest|higher|top|better)(?:[- ](?:rated|rating|reviewed))?)/,
  ],
];
const spots = [
  /(?:first|1st|1|one|top|pehla)/,
  /(?:second|2nd|2|two|doosra)/,
  /(?:third|3rd|3|three|teesra)/,
];
const noun = "(?:one|option|dish|item|choice|meal|thing|wala)";
export function onList(raw, count) {
  const tail =
    /(?: (?:over )?(?:add |order )?(?:karo|kar do|kardo|de do|dedo|chahiye)| (?:over )?(?:there|here)| (?:from|of|out of|among|in|on) (?:there|here|these|those|them|that|this|(?:the|that|this|your) (?:list|options|above|three|two|lot))| (?:that )?you (?:just )?(?:showed|suggested|listed|gave|said)(?: me)?| (?:to|in) (?:my |the )?(?:cart|order|bag)| for me| please| thanks)+$/;
  let s = raw.replace(/[,]/g, "").replace(tail, "");
  const pointed = s !== raw;
  // "Is the second one spicy" and "how much does it cost" ask about one dish.
  const asked =
    /^(?:is|does|will|how (?:much|spicy|long|fast|many minutes)(?: (?:is|does|will|for))?|what(?:'|’)?s in|when will) (?:the )?((?:option |number )?(?:first|second|third|last|[123])(?: (?:one|option|dish))?)(?: (?:is|be|take|cost|spicy|hot|mild|have|come|arrive|contain|veg|vegetarian)\b.*)?$/.exec(
      s,
    );
  if (asked)
    s =
      "tell me about " +
      /first|second|third|last|\d/.exec(asked[1])[0] +
      " option";
  const about =
    /^(?:tell me (?:more )?about|what about|how about|(?:which|what)(?: (?:one|option|dish))?(?: is| has|(?:'|’)s)?) /.exec(
      s,
    );
  if (about) s = s.slice(about[0].length);
  const lead =
    /^(?:(?:ok(?:ay)?|hmm+|um+|so|then|and|alright|please|yeah|just|let(?:'|’)?s|(?:can|could|would|will) you|i think|i (?:want|need|choose|pick)|i(?:'|’)?(?:d| would) (?:like|love|prefer)|i(?:'|’)?ll (?:have|take|go (?:with|for))|i will (?:have|take)|go (?:with|for)|give me|get me|get|put|select|take|pick|choose|add|order|have)(?: to (?:have|order|try|add))? )+/.exec(
      s,
    );
  if (lead) s = s.slice(lead[0].length);
  s = s.replace(/^the /, "");
  const ends = " ?" + noun + "?$";
  const named = new RegExp(" ?" + noun + "$").test(s);
  const verb = about ? "tell me about " : "";
  const at = /^last\b/.test(s)
    ? count
    : /^middle\b/.test(s) && count === 3
      ? 2
      : 1 +
        spots.findIndex((spot) =>
          new RegExp(
            "^(?:(?:number|no|option|dish|item|choice|#) ?)?" +
              spot.source +
              ends,
          ).test(s),
        );
  // "Add one" is a quantity, and "I want two" could be. Those need more words.
  const counted = /^(?:one|two|three|1|2|3)$/.test(s) && lead && !pointed;
  if (at && !counted && (!/^(?:last|middle)/.test(s) || named || pointed))
    return verb + "option " + at;
  for (const [word, pattern] of superlatives) {
    if (!new RegExp("^" + pattern.source + ends).test(s)) continue;
    // "Cheaper" alone asks for other dishes. "The cheaper one" picks from these.
    if (!about && !named && !pointed && (!lead || /er$|^(?:more|less)/.test(s)))
      return raw;
    return about ? "which is the " + word : "take the " + word + " one";
  }
  return raw;
}
// "Two of the second one" names a dish on the list and how many to add.
export function portionsOf(raw, count) {
  const m =
    /^((?:(?:please|can you|add|order|get|take|give me|i want|i(?:'|’)ll take) )*)(\d{1,2}|two|three|four|five|six) (?:portions? |plates? |x )?of (.+)$/.exec(
      raw,
    );
  if (!m) return;
  const said = onList(m[3] + " there", count);
  if (!/^(?:option \d|take the)/.test(said)) return;
  const words = { two: 2, three: 3, four: 4, five: 5, six: 6 };
  return { said, quantity: words[m[2]] ?? Number(m[2]) };
}

// "The first and the third", or "add all three".
export function several(raw, count) {
  if (
    /^(?:add|order|take|get|i(?:'|’)ll take|i want|give me) (?:me )?(?:both|all|everything)(?: (?:two|three))?(?: of (?:them|these|those))?(?: please)?$/.test(
      raw,
    )
  )
    return Array.from({ length: count }, (_, i) => i);
  const parts = raw.split(/,? and |, | & | \+ /);
  if (parts.length < 2 || parts.length > 3) return;
  const verb = /^(?:add|order|take|get|i(?:'|’)ll take|i want|give me) /.exec(
    raw,
  );
  const picked = parts.map((part, i) => {
    const said = onList((i && verb ? verb[0] : "") + part + " there", count);
    return Number(/^option (\d)$/.exec(said)?.[1]) - 1;
  });
  if (picked.every((i) => i >= 0 && i < count)) return [...new Set(picked)];
}
const relative =
  /^(?:(?:i(?:'|’)ll take|take|pick|choose|add|order|get me|go with) (?:the )?|(?:the )?(?=.* (?:one|option|wala)\b))(fastest|quickest|cheapest|most expensive|slowest|mildest|spiciest|highest rated|best rated|sabse sasta|sabse jaldi)(?: one| option| wala)?(?: please)?$/;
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
        (d.allergens.length
          ? "\nThe menu lists these allergens: " +
            d.allergens.join(", ").replaceAll("_", " ")
          : "\nThe menu lists no allergens") +
        ". It can’t verify cross-contact.",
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
