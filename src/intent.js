import { byRestaurant, dishes, restaurants } from "./catalog.js";

import { limits } from "./phrases.js";
import { hear, timeless } from "./guard.js";

const names = [
  ...new Set(dishes.map((d) => d.name.toLowerCase().split(" (")[0])),
].sort((a, b) => b.length - a.length);
const cuisines = [...new Set(restaurants.map((r) => r.cuisine.toLowerCase()))];
const dietRank = ["nonveg", "eggetarian", "veg", "jain"];
const words = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  ek: 1,
};
const allergyWords = {
  peanut: "peanuts?|groundnuts?",
  tree_nut: "tree[ _-]?nuts?|cashews?|almonds?",
  dairy: "dairy|milk",
  egg: "eggs?",
  soy: "soya?",
  gluten: "gluten|wheat",
  shellfish: "shellfish|prawns?|shrimp|crab",
};
const allergyTerm = new RegExp(
  "\\b(?:" + Object.values(allergyWords).join("|") + "|nuts?)\\b",
  "g",
);
const series =
  allergyTerm.source +
  "(?:(?:\\s*[,/&+]\\s*(?:(?:and|or)\\s+)?|\\s+(?:and|or)\\s+)" +
  allergyTerm.source +
  ")*";
const allergyGroup = new RegExp(
  "\\b(?:no|without|avoid|exclude|skip|free of)\\s+(?:(?:any|all|the)\\s+)?" +
    series +
    "|" +
    series +
    "(?:[ -]free| allerg(?:y|ies)| se allergy| ke bina)",
  "g",
);
const countedFood = new RegExp(
  "(?<![\\d.] ?|(?:under|rated|above|over|than|spice|₹) ?)\\b(\\d{1,4}) (?:more |extra |plain |veg |spicy )?(?:" +
    names.join("|") +
    "|dosa|idli|biryani|vada|paratha|roll|thali|noodles|samosa|burger|pizza)",
);
const vagueCount = new RegExp(
  "\\b(?:\\d{1,2} ?(?:-|–|to|or) ?\\d{1,2}|a few|several|lots of|a lot of|a bunch of|half an?) (?:portions? of |plates? of |more )?(?:" +
    names.join("|") +
    "|plates?|portions?|dosa|idli|biryani|vada|paratha|roll|thali|noodles|samosa|burger|pizza)",
);
export function parse(text, prior = {}) {
  const heard = hear(
    timeless(
      limits(
        text
          .normalize("NFKC")
          .replace(/[\u200B-\u200D\uFEFF]/g, "")
          .toLowerCase()
          .replace(/(\d),(\d{3})/g, "$1$2"),
      ),
    ),
  );
  const s = heard.s
    .replace(/\bbiryanis\b/g, "biryani")
    // Browsers transcribe a spoken "idli" as the English word.
    .replace(/\bidl(?:y|ys|ies)\b/g, "idli")
    .replace(/teekha|tikha|teekhi/g, "spicy")
    .replace(/\b(?:doodh|dudh)\b/g, "milk")
    .replace(/\b(?:anda|ande)\b/g, "egg")
    .replace(/\b(?:moongfali|mungfali)\b/g, "peanut")
    .replace(/\bbina\s+/g, "without ")
    .replace(/\b(?:jyaada|zyada) mirch\b/g, "spicy")
    .replace(/\b(?:doses|dosas|idlis|burgers|samosas|pizzas|rolls)\b/g, (x) =>
      x.slice(0, -1),
    )
    .replace(/(?:bahut |zyada |jyaada )?spicy (?:nahi|nahin)/g, "mild")
    .replace(/\b(?:(?:isn.t|not) (?:too|very)|not that) spicy\b/g, "mild")
    .replace(/kam spicy/g, "less spicy")
    .replace(
      /(?:make sure |ensure )?(?:it )?(?:does not|doesn.t|shouldn.t|should not) (?:contain|include|have) /g,
      "without ",
    )
    .replace(/\b(?:no|without|avoid) paneer\b/g, "without dairy")
    .replace(
      /(?:can't|cannot|can’t) (?:have|eat|tolerate)|allergic (?:to|towards)|leave out|hold the|strictly avoid/g,
      "avoid",
    )
    .replace(
      /(?:do not|don't|don’t|never) (?:want (?:you )?to )?(?:include|add|use) (?:any )?/g,
      "without ",
    )
    .replace(
      /no more than|not more than|at most|(?:my )?(?:cap|limit|budget) (?:is|of)/g,
      "under",
    )
    .replace(/(?:a )?quarter (?:of )?an hour/g, "15 minutes")
    .replace(/half (?:an )?hour/g, "30 minutes")
    .replace(/\b(?:a )?(?:couple|pair) of\b/g, "2 portions of")
    .replace(/\b(?:half a dozen|half dozen)\b/g, "6 portions")
    .replace(/\b(?:a dozen|dozen)\b/g, "12 portions")
    .replace(
      /\b(?:don't go over|do not exceed|cap it at|spend at most|less than|no more than)\b/g,
      "under",
    )
    .replace(
      /\b(?:allergy to|intolerant to|stay away from|steer clear of|steering clear of|sensitive to|can't do)\b/g,
      "avoid",
    )
    .replace(/aadha ghanta|half an hour/g, "30 minutes")
    .replace(/do kar do/g, "make it 2")
    .replace(/do plate/g, "2 plates")
    .replace(/(\d+) minute mein/g, "$1 minutes")
    .replace(/(\d+)\s*(?:ke )?(?:andar|se kam)/g, "under $1")
    .replace(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|ek)\b/g,
      (k) => words[k],
    );
  const noHeat =
    /\b(?:(?:no|without|zero|avoid) (?:any )?(?:spice|heat|chill?i|mirch)|not (?:at all )?spicy|non[- ]?spicy|spice[- ]free|mirch nahi)\b/;
  const spice = s
    .replace(noHeat, "")
    .match(
      /\b(?:(max(?:imum)?|up to) )?(?:spice|heat)(?: level| tolerance)?\s*(?:of |is |at |: ?)?(under |up to |max )?(-?\d+(?:\.\d+)?)\b(?:\/5)?|\b(\d+)\/5 (?:spice|heat)\b/,
    );
  const pricing = (spice ? s.replace(spice[0], "") : s).replace(
    /\d+(?:\.\d+)?\s*(?:mg|g|gms?|grams?|k?cal(?:ories)?|carbs?|protein)\b/g,
    "",
  );
  const limit =
    pricing.match(
      /(?:under|below|within|budget(?: of)?|up to|max(?:imum)?|less than|around|upto|at most|<=?)\s*(?:₹|rs\.?|inr)?\s*(\d+)\b(?!\s*(?:min|mins|minutes)\b)/,
    )?.[1] ??
    s
      .match(/₹\s*(\d+)|(\d+)\s*(?:rs|rupees|bucks)/)
      ?.slice(1)
      .find(Boolean);
  const minutes = s.match(/(\d+)\s*(?:min|minute)/)?.[1];
  const rating = s.match(
    /(?:rated?|rating)\s*(?:above|over|at least)?\s*([\d.]+)/,
  )?.[1];
  const qty =
    s.match(
      /(?:make (?:it|that)|for|quantity|change to|set to)\s+(\d+)\b(?!\s*(?:min|rs|rupee))/,
    )?.[1] ??
    s.match(/\b(\d+)\s*(?:x\b|portions?|plates?|people|servings?|of\b)/)?.[1] ??
    s.match(
      /^(?:(?:order|add|send|get|me|please|i want|bring|us)\s+)*(\d+)\s+(?!min|rs|rupee|ke\b|under)/,
    )?.[1] ??
    // "I'm vegetarian, order 3 dosas" asks for three as well.
    s.match(
      /\b(?:order|add|get|send|want|need|bring|buy)(?: (?:me|us|in))? (\d+)\b(?!\s*(?:min|rs|rupee|star|\/|more\b|under|off|%))/,
    )?.[1] ??
    (/\b(?:options|ideas|choices|suggestions|dishes)\b/.test(s)
      ? undefined
      : s.match(countedFood)?.[1]);
  // Never read the trailing digits of a signed or fractional portion as an order.
  const portionText = s
    .replace(/\d+\/5\s+(?:spice|heat|stars?)\b|\d+\.\d+\s+stars?\b/g, "")
    .replace(
      /(?:rating|rated?|spice|heat)\s+(?:above |at least |level )?\d+[./]\d+/g,
      "",
    );
  // "3-4 dosas" and "a few dosas" need a number before anything is added.
  const vague = vagueCount.test(portionText);
  const invalidQuantity =
    vague ||
    /(?:^|[\s,])(?:[-−]\s*\d+|\d+[./]\d+)(?:\s*(?:portions?|servings?|plates?|people|x)\b|(?=\s+[a-z]|$))/.test(
      portionText,
    );
  const quantity = Number(
    qty ??
      (/(?<!let.?s |lets |us |to |ll |just |can )\bdo (?:plate|paneer|dosa|biryani)/.test(
        s,
      )
        ? 2
        : 1),
  );
  const excluded = new Set([
    ...(prior.exclude_allergens ?? []),
    ...heard.allergens,
  ]);
  for (const [key, pattern] of Object.entries(allergyWords)) {
    const term = "(?:" + pattern + ")";
    if (
      new RegExp(
        "\\b(?:no|without|avoid|allergic to|exclude|skip|free of)\\s+(?:(?:any|all|the)\\s+)?" +
          term +
          "\\b|\\b" +
          term +
          "(?:[ -]free| allergy| se allergy| nahi| mat| ke bina)",
      ).test(s)
    )
      excluded.add(key);
  }
  if (/\b(?:no|without|avoid|allergic to) nuts?\b|nut[- ]free/.test(s)) {
    excluded.add("tree_nut");
    excluded.add("peanut");
  }
  // Keep the conservative list check for qualified ingredients such as
  // "no peanut oil, milk or eggs", where a qualifier breaks a plain list.
  for (const clause of s.matchAll(
    /\b(?:no|without|avoid|exclude|skip|free of) ([a-z_, &/+-]+)/g,
  )) {
    for (const part of clause[1].split(/[,/&+]|\b(?:and|or)\b/)) {
      const start = part
        .trim()
        .replace(/^(?:and |or )?(?:any |all |the )?/, "");
      for (const [key, pattern] of Object.entries(allergyWords))
        if (new RegExp("^(?:" + pattern + ")\\b").test(start))
          excluded.add(key);
    }
  }
  // Only expand coordinated allergen names next to an exclusion or allergy marker.
  // This also handles "soy,egg & milk", Oxford commas and "milk and egg allergy".
  for (const match of s.matchAll(allergyGroup)) {
    for (const word of match[0].matchAll(allergyTerm)) {
      if (/^nuts?$/.test(word[0])) {
        excluded.add("peanut");
        excluded.add("tree_nut");
      } else {
        for (const [key, pattern] of Object.entries(allergyWords))
          if (new RegExp("^(?:" + pattern + ")$").test(word[0]))
            excluded.add(key);
      }
    }
  }
  if (/\b(?:eggless|no eggs?)\b/.test(s)) excluded.add("egg");
  const requested =
    heard.diet && !/\bjain\b/.test(s)
      ? heard.diet
      : /\bjain\b/.test(s)
        ? "jain"
        : /\bnon[- ]?veg/.test(s)
          ? "nonveg"
          : /\bveg(?:etarian)?\b/.test(s)
            ? "veg"
            : /eggetarian/.test(s)
              ? "eggetarian"
              : "nonveg";
  const diet =
    dietRank[
      Math.max(dietRank.indexOf(requested), dietRank.indexOf(prior.diet))
    ];
  const filters = { ...prior, diet, exclude_allergens: [...excluded] };
  if (heard.avoid.length)
    filters.avoid = [...new Set([...(prior.avoid ?? []), ...heard.avoid])];
  if (heard.firm.length || (heard.standing && diet !== "nonveg"))
    filters.standing = {
      ...prior.standing,
      ...(heard.standing && diet !== "nonveg" && { diet }),
      avoid: [...new Set([...(prior.standing?.avoid ?? []), ...heard.firm])],
    };
  if (limit)
    filters.max_price = Math.min(Number(limit), prior.max_price ?? Infinity);
  if (minutes)
    filters.max_eta = Math.min(Number(minutes), prior.max_eta ?? Infinity);
  const level = spice && Number(spice[3] ?? spice[4]);
  const contradictoryHeat =
    noHeat.test(s) &&
    (/\bspicy\b/.test(s.replace(noHeat, "")) || (level ?? 0) > 0);
  const invalidSpice =
    spice && (!Number.isInteger(level) || level < 0 || level > 5);
  const heatRequested =
    noHeat.test(s) ||
    !!spice ||
    /medium (?:spice|heat)|mild|spicy|spiciest|low spice|light|halka|hot food/.test(
      s,
    );
  if (noHeat.test(s)) {
    filters.max_spice = 0;
    delete filters.min_spice;
  } else if (spice && !invalidSpice) {
    filters.max_spice = level;
    if (spice[1] || spice[2] || spice[0].includes("tolerance"))
      delete filters.min_spice;
    else filters.min_spice = level;
  } else if (/medium (?:spice|heat)|moderately spicy/.test(s)) {
    filters.min_spice = filters.max_spice = 3;
  } else if (/mild|less spicy|low spice|light|halka/.test(s)) {
    filters.max_spice = 2;
    delete filters.min_spice;
  } else if (/spicy|spiciest|hot food/.test(s)) {
    filters.min_spice = 4;
    delete filters.max_spice;
  }
  const target = s
    .split(/\b(?:instead of|swap|replace|change)\b/)
    .at(-1)
    .split(/\b(?:with|for|to)\b(?!\s*\d)/)
    .at(-1);
  const foodText = /swap|replace|change/.test(s) ? target : s;
  const rest = restaurants.find((r) => foodText.includes(r.name.toLowerCase()));
  // Resolve venue names before treating "sweet" or "sweets" as dessert.
  const food = (
    rest ? foodText.replace(rest.name.toLowerCase(), "") : foodText
  ).replace(/\b(meetha|sweet dish|sweets?)\b/g, "dessert");

  const named = s.match(/\bfrom\s+([a-z][a-z ']*\d+)\b/)?.[1];
  const cuisine =
    cuisines.find((c) => food.includes(c)) ??
    (/dessert/.test(food) ? "desserts" : undefined);
  const query =
    names.find((n) => food.includes(n)) ??
    food.match(
      /\b(?:chicken biryani|masala dosa|fried rice|chicken|paneer|dosa|noodles|rice|prawn|mutton|fish|dal|salad|idli|vada|biryani|brownie|chaat|paratha|chole|thali|khichdi|upma|manchurian|roll|chikki|bhaji|pizza|burger|sushi|pasta|samosa|taco|sandwich|ice cream|soup|momos|poha)\b/,
    )?.[0];
  const unknownAllergy =
    /allerg|without|avoid|\bno\b|\w-free\b/.test(s.replace(noHeat, "")) &&
    !heard.allergens.length &&
    !Object.values(allergyWords).some((pattern) =>
      new RegExp("\\b(?:" + pattern + ")\\b").test(s),
    ) &&
    !/nuts?/.test(s);
  return {
    s,
    filters,
    quantity,
    explicitQuantity: qty != null,
    invalidQuantity,
    query,
    cuisine,
    rating: rating ? Number(rating) : undefined,
    restaurant: rest?.name ?? named,
    unknownAllergy,
    invalidSpice,
    contradictoryHeat,
    heatRequested,
    unsure: heard.unsure.filter((a) => !excluded.has(a)),
  };
}

const exclusion = /\b(?:no|not|without|avoid|exclude|skip|allerg\w*|don.t)\b/;

// One order comes from one restaurant, and each dish belongs to one cuisine.
// Read each food in a request with its own quantity and restaurant.
export function splitWants(text) {
  return text
    .split(/[.!?;\n]+\s+/)
    .flatMap((sentence) => {
      // "No nuts and seafood" excludes both unless the second part asks for food.
      let excluding = false;
      return sentence
        .split(/,?\s+(?:and|plus|aur|\+|&|along with)\s+|,\s+/)
        .filter((clause) => {
          const listed = excluding;
          excluding ||= exclusion.test(clause);
          return (
            !listed ||
            /\b(?:some|also|order|add|get|want|like|recommend|suggest)\b/.test(
              clause,
            )
          );
        });
    })
    .map((clause) => {
      // Ignore foods named after an exclusion, such as "no sweets".
      const wanted = clause.split(exclusion)[0];
      const { query, cuisine, quantity, restaurant } = parse(wanted);
      // "Healthy" also describes a dish from another kitchen.
      if (!query && (!cuisine || cuisine === "healthy")) return;
      return {
        clause,
        query,
        cuisine,
        quantity,
        restaurant,
        name:
          query ??
          (cuisine === "desserts"
            ? "sweets"
            : /food$/.test(cuisine)
              ? cuisine
              : cuisine + " food"),
        kitchens: query
          ? new Set(
              dishes
                .filter((d) => d.name.toLowerCase().includes(query))
                .map((d) => byRestaurant.get(d.restaurant_id).cuisine),
            )
          : new Set(
              restaurants
                .map((r) => r.cuisine)
                .filter((c) => c.toLowerCase() === cuisine),
            ),
      };
    })
    .filter(Boolean);
}
// Names what the diner wants when no single restaurant can cover it.
export function separateOrders(text) {
  const wants = splitWants(text);
  if (wants.length < 2) return;
  const venues = new Set(wants.map((w) => w.restaurant).filter(Boolean));
  const fits = (want) => !want.kitchens.isDisjointFrom(wants[0].kitchens);
  const rest = wants.filter((want) => !fits(want));
  if (rest.length || venues.size > 1) return wants;
}

const food = (text) => parse(text).query ?? parse(text).cuisine;
const turn =
  /[,.;!?…\s—-]+(?:oh |uh |um |oops )?(?:(?:(?:no|sorry|wait|actually|scratch that|i mean(?:t)?|rather)[,.\s]+)+(?:(?:can you |please |just )*(?:change|make|switch) (?:it|that|them) (?:to )?|i (?:want|meant?|need) |i(?:.d| would) (?:like|prefer|rather have) |(?:let.s )?(?:go with|do|get) )?|(?:change|switch) (?:it|that|them) to )(?:a |an |the |some )?/i;
// Speech arrives with its corrections: "a dosa, no, change it to idli".
export function settle(text) {
  const m = turn.exec(text);
  if (!m) return text;
  const before = text.slice(0, m.index);
  const after = text.slice(m.index + m[0].length).trim();
  const had = parse(before).query;
  if (!before.trim() || !after || !food(before)) return text;
  // "Biryani, no paneer" is an exclusion, not a change of mind.
  if (/^\W*(?:no)[,\s]*$/i.test(m[0].trim()) && !/no\s*,/i.test(m[0]))
    return text;
  if (
    /^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)$/i.test(
      after.replace(/[.!?]+$/, ""),
    )
  )
    return had ? "order " + after.replace(/[.!?]+$/, "") + " " + had : text;
  if (!food(after)) return text;
  const at = had ? before.toLowerCase().lastIndexOf(had) : -1;
  if (at < 0 || parse(after).explicitQuantity) return "order " + after;
  return before.slice(0, at) + after;
}

// "From Dosa Express" is enough when the city has only one.
export function expandVenue(text, city) {
  for (const r of restaurants) {
    if (r.city !== city) continue;
    const base = r.name.replace(/ \d+$/, "").toLowerCase();
    if (!text.includes(base) || new RegExp(base + " \\d").test(text)) continue;
    const twins = restaurants.filter(
      (x) => x.city === city && x.name.toLowerCase().startsWith(base + " "),
    );
    if (twins.length === 1) return text.replace(base, r.name.toLowerCase());
  }
  return text;
}
