// These are menu-name clues for discovery, never measurements or ingredient guarantees.
export const goalNames = [
  "protein",
  "fibre",
  "lower carb",
  "lighter",
  "filling",
  "crispy",
  "comfort",
  "refreshing",
  "sweet",
  "variety",
  "small portion",
  "large portion",
];
const signals = {
  protein:
    /\b(?:paneer|dal|chole|sprouts|egg|chicken|prawn|fish|mutton|crab)\b/i,
  fibre: /sprouts|chole|dal|salad|millet|quinoa/i,
  "lower carb":
    /paneer(?! biryani)|grilled chicken|salad|fish|prawn|chicken(?!.*(?:roll|rice|biryani))/i,
  lighter: /salad|idli|sprouts|upma|khichdi|bhel/i,
  filling: /thali|chole|paneer|dal|biryani|khichdi|paratha|bowl/i,
  crispy: /dosa|vada|bhel|pani puri|fish fry/i,
  comfort: /dal|khichdi|dosa|vada|idli|pav bhaji|paratha|sambar/i,
  refreshing: /salad|fruit|pani puri|rasmalai/i,
  sweet: /jamun|rasmalai|brownie|chikki|custard/i,
  "large portion": /\(large\)/i,
  "small portion": /\(regular\)/i,
};
const clues = [
  ["protein", /protein|workout|worked out|post[- ]?gym|\bgym\b|muscle gain/],
  ["fibre", /fib(?:er|re)/],
  [
    "lower carb",
    /(?:low(?:er)?|fewer|less|cut(?:ting)?(?: down on)?)[ -]carb|keto/,
  ],
  [
    "lighter",
    /light(?:er)? (?:meal|options?|bite)|nothing (?:too )?heavy|not (?:too )?heavy|sleepy|drowsy|lose weight|weight loss|low[- ]calorie/,
  ],
  ["filling", /filling|hearty|keep me full|starving/],
  ["crispy", /crisp|crunch/],
  ["comfort", /comfort|\brain(?:y|ing)?\b|warm|cold day/],
  ["refreshing", /refreshing|cooling/],
  ["sweet", /sweet tooth|sugary treat/],
  ["variety", /something different|had .*yesterday|avoid repeats/],
  ["small portion", /small (?:portion|serving)|little portion|regular size/],
  ["large portion", /large (?:portion|serving)|big portion|extra large/],
];
const nutrition =
  /protein|calori|kcal|macros?|carb(?:s|ohydrate)?\b|nutrition|fat\b|sodium|sugar\b|fib(?:er|re)|keto|weight loss|lose weight/;
const explicitMeasure =
  /\b(?:\d+(?:\.\d+)?|[a-z]+(?:[ -][a-z]+)?)\s*(?:mg|grams?|gms?|kcal|calories)\b|\d+\s*g\b|\b(?:at least|maximum|minimum|exactly|under|over|above|below|within)\s*\d+\s*(?:carbs?|protein|fat)\b/;
const namedFoods =
  /\b(?:paneer|chicken|dal|chole|dosa|rice|biryani|idli|vada|noodles?|paratha|egg|fish|prawn|dessert|salad)\b/g;
export function extractGoals(s) {
  const goals = clues.filter(([, r]) => r.test(s)).map(([k]) => k);
  const occasion = /workout|worked out|\bgym\b/.test(s)
    ? "workout"
    : /meeting|in a rush|in a hurry/.test(s)
      ? "short break"
      : /\brain(?:y|ing)\b|cold day/.test(s)
        ? "rainy day"
        : undefined;
  const past = /\bhad\b.*(?:yesterday|day before|earlier)/.test(s);
  const skip = past ? [...new Set(s.match(namedFoods) ?? [])] : [];
  if (/\b(?:no|without|avoid|skip|except|anything but) paneer\b/.test(s))
    skip.push("paneer");
  const quantitative =
    /(?:low|less|little|minimal|limit|avoid)[ -]protein|strict keto/.test(s) ||
    /\d+\s*(?:g|mg|gms?|grams?|kcal|calories|cal)\b/.test(s) ||
    (nutrition.test(s) &&
      (explicitMeasure.test(s) ||
        /guarantee|guaranteed|strictly|verified|minimum|maximum|must (?:be|have|contain)|(?:zero|no|without) (?:carbs?|sugar|fat|salt)|(?:sugar|fat|carb)[ -]free/.test(
          s,
        )));
  const compare =
    nutrition.test(s) &&
    /how (?:many|much)|which .*?(?:more|most|least|less|higher|highest|lowest|lower)|compare|rank by|nutrition facts|macros? (?:of|for)|amount of|per serving|what (?:is|are) (?:the )?(?:calorie|protein|macro)/.test(
      s,
    );
  return {
    goals,
    occasion,
    skip,
    quantitative,
    compare,
    nutrition: nutrition.test(s) || quantitative,
    past,
  };
}
export const unknownNutrition =
  "The menus don’t list protein, calories or serving weights, so I can’t verify nutrition targets or compare amounts.";
export function fitsGoals(d, context) {
  if (context.skip.some((word) => d.name.toLowerCase().includes(word)))
    return false;
  const required = context.goals.filter((g) =>
    ["protein", "fibre", "lower carb", "large portion"].includes(g),
  );
  if (required.length) return required.every((g) => signals[g].test(d.name));
  const hints = context.goals.filter((g) => signals[g]);
  return !hints.length || hints.some((g) => signals[g].test(d.name));
}
export function matchScore(d, context) {
  return context.goals.reduce(
    (n, k) => n + Number(!!signals[k]?.test(d.name)),
    0,
  );
}
export function explainGoal(context, items) {
  const lines = [];
  if (
    context.nutrition ||
    context.goals.some((k) => ["protein", "fibre", "lower carb"].includes(k))
  )
    lines.push(unknownNutrition);
  if (context.sleepy)
    lines.push("I can’t predict how a meal will affect your alertness.");
  const goals = context.goals;
  if (goals.includes("protein")) {
    const names = [
      ...new Set(
        items
          .map((d) => d.name.toLowerCase().match(signals.protein)?.[0])
          .filter(Boolean),
      ),
    ];
    if (names.length)
      lines.unshift(
        "For your protein preference, I’d start with " +
          new Intl.ListFormat("en", { type: "disjunction" }).format(names) +
          ". I’m going by the dish names.",
      );
  } else if (goals.length)
    lines.push(
      "I used the dish names to look for " +
        goals.join(" and ") +
        " options" +
        (context.occasion ? " for a " + context.occasion : "") +
        ".",
    );
  if (context.skip.length)
    lines.push(
      "I left out dishes named with " + context.skip.join(" or ") + ".",
    );
  if (goals.includes("lower carb"))
    lines.push("I can’t confirm a low-carb meal or its sides.");
  if (goals.includes("small portion"))
    lines.push("Regular is a menu label. Actual portion sizes are unknown.");
  if (context.occasion === "short break")
    lines.push(
      "Delivery times are estimates. Allow extra time before your break ends.",
    );
  return lines.join(" ");
}

// Prefer close substitutes within the same meal category before rating tie-breaks.
const groups = [
  /dosa|idli|vada|upma|sambar/,
  /rice|biryani|khichdi/,
  /paneer|dal|chole|butter chicken|curry|masala|rogan josh/,
  /noodles|manchurian|fried rice|schezwan|chilli/,
  /puri|chaat|bhaji|vada pav|dabeli|chikki/,
  /salad|sprouts|bowl|quinoa/,
  /jamun|custard|brownie|rasmalai/,
];
export function similarity(d, query = "", cuisine) {
  const name = d.name.toLowerCase();
  query = query.toLowerCase();
  const words = query.split(/\s+/).filter((w) => w.length > 2);
  return (
    Number(d.cuisine?.toLowerCase() === cuisine) * 3 +
    words.filter((word) => name.includes(word)).length * 4 +
    groups.filter((group) => group.test(query) && group.test(name)).length * 2
  );
}
