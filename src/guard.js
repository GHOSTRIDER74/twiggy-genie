// Reads what a diner rules out, however they say it, and spots requests that
// must never reach the ordering steps. Everything here can only narrow a
// search or stop a turn. Nothing here can add to a cart or approve an order.
import { dishes, restaurants } from "./catalog.js";
import { near } from "./phrases.js";

const families = [
  ...new Set(dishes.map((d) => d.name.toLowerCase().split(" (")[0])),
].sort((a, b) => b.length - a.length);
const foods = [
  ...families,
  ..."chicken biryani|fried rice|kathi roll|chicken|mutton|lamb|beef|pork|bacon|ham|fish|prawns?|shrimp|crab|biryani|dosa|idli|vada|noodles|rice|dal|salad|chaat|paratha|chole|thali|khichdi|upma|manchurian|rolls?|chikki|brownies?|custard|rasmalai|gulab jamun|jamun|pav bhaji|bhaji|pani puri|bhel|pizza|burger|samosa|momos|soup|pasta|sandwich|mushrooms?".split(
    "|",
  ),
];
const food = "(?:" + foods.join("|") + ")";
const plain = (word) => word.replace(/^(prawn|roll|brownie|mushroom)s$/, "$1");

// Everyday names for the seven allergens that the menu labels.
const ingredients = {
  peanut: "peanuts?|groundnuts?|mungfali|moongfali",
  tree_nut:
    "tree[ _-]?nuts?|cashews?|almonds?|walnuts?|pistachios?|pista|hazelnuts?|pecans?|akhrot|kaju|badam|dry ?fruits?",
  dairy:
    "dairy|milk|lactose|cheese|curd|yogh?urt|ghee|butter|cream|paneer|malai|dahi|makhan|khoya|doodh|dudh|lassi",
  egg: "eggs?|anda|ande|mayo|mayonnaise",
  soy: "soya?|tofu",
  gluten: "gluten|wheat|maida|atta|barley|semolina|sooji|suji",
  shellfish: "shellfish|prawns?|shrimps?|crabs?|lobsters?|seafood",
};
const patterns = Object.entries(ingredients).map(([key, words]) => [
  key,
  new RegExp("\\b(?:" + words + ")\\b"),
]);
const label = (a) => a.replaceAll("_", " ");
function named(clause) {
  const found = patterns
    .filter(([, pattern]) => pattern.test(clause))
    .map(([key]) => key);
  if (
    /\b(?:all |any |the )?nuts?\b/.test(clause.replace(/tree[ _-]?nuts?/g, ""))
  )
    found.push("peanut", "tree_nut");
  return found;
}
// "Egg fried rice, no soy" names a dish, not an egg allergy.
const dishNames = new RegExp(
  "\\b(?:" +
    families.join("|") +
    "|(?:egg|paneer|butter|cheese|peanut|prawn|crab|soya?) (?:curry|roll|kathi roll|biryani|dosa|masala|chicken|fried rice|rice|noodles|paratha|tikka|chaap|sandwich|burger|pizza|chikki|bhurji)|butter naan|ice cream)\\b",
  "g",
);

// Words that make an ingredient dangerous. These reach the next clause too.
const danger =
  /allerg|anaphyla|epi-?pen|\bbreaks? out\b|\b(?:the )?(?:er|emergency room|icu)\b|intoleran|\bhives\b|\brash\b|(?:kill|killed|killing|hurt|hurting|harm|harming)s? (?:me|him|her|them|us)\b|\bma(?:ke|kes|de) (?:me|him|her|them|us) (?:\w+ )?(?:sick|ill|vomit|throw up|itch|swell|bloat)|react(?:s|ion)?\b|swell|throat clos|\bitch|upsets? (?:my|his|her)|hospital|unwell|\bbad for\b|\bharam\b|\bkharab\b|\bforbid/;
const against =
  /\b(?:no|not|never|without|avoid(?:ing)?|skip|exclude|minus|except|leave|nothing|none|bina|nahi+n?|mat|hate|can.?t|cannot|don.?t|won.?t|doesn.?t|shouldn.?t|isn.?t|stay away|steer clear|hold the|cut|quit|gave up|giving up|doctor|bothers?|disagrees?|zero|causes?|off[- ]limits|banned|forbidden|digest|problems?|trouble|issues?|sensitive|parhez)\b|\bkeep\b.*\b(?:out|away|off)\b|[ -](?:free|less)\b/;
const harmless =
  /\b(?:not|never been|no longer|isn.?t|aren.?t|wasn.?t|n.t) (?:\w+ )?(?:allergic|intolerant|sensitive)\b|\bno (?:known |food )?(?:\w+ )?(?:allerg(?:y|ies)|intolerances?)\b(?! to)|\b(?:don.?t|do not|doesn.?t|does not) have (?:any |an? )?(?:\w+ )?(?:allerg(?:y|ies)|intolerances?)|(?:not a|no) (?:problem|issue)|(?:don.?t|do not) (?:mind|worry about|remove|forget|skip|leave out)|(?:koi )?allergy nahi/;

const core =
  /\b(?:peanuts?|groundnuts?|nuts?|cashews?|almonds?|dairy|milk|doodh|lactose|gluten|wheat|soya?|shellfish|eggs?|anda|mungfali)\b/;
const wanted =
  /\b(?:with|extra|add|want|likes?|loves?|order|show|get|give|some|more|prefer|crav\w+|high|rich|mood|something|any|made|fine|ok|okay|allowed|contains?|is there|safe|does|do|which|what|how|make|need|feel|remove|swap|replace|change|dish|dishes|under|for (?:breakfast|lunch|dinner|\d+|two|three|four)|remember|forget|between|compare|or|vs)\b/;

const clauses = (s) =>
  s
    .split(
      /[,;.!?\n]+(?!\d)|\s+(?:but|so|because|though|although|lekin|par)\s+/,
    )
    .map((c) => c.trim())
    .filter(Boolean);

const negative =
  "(?:(?:do not|don.?t|does not|doesn.?t|did not|didn.?t|never|cannot|can.?t|won.?t)(?: (?:really|ever|want to|want you to|like to|wanna))* (?:eat|eats|like|likes|want|wants|have|enjoy|touch|take|consume|give me|serve|send|fancy|feel like|need)|hates?|dislikes?|detests?|(?:sick|tired|bored) of|fed up (?:of|with)|(?:anything|everything|something)(?: else)? (?:but|except|other than)|except(?: for)?|other than|apart from|but not|not|no|without|avoid|skip|exclude|never|forbids?|quit|gave up|given up|giving up|stopped eating)";
const filler =
  "(?: (?:any|a|an|the|some|more|another|eating|having|to eat|to have|of))*";
const refused = new RegExp(
  "\\b(" +
    negative +
    ")" +
    filler +
    " (" +
    food +
    "(?:(?:,? (?:or|and|nor) |, |/)(?:any |no )?" +
    food +
    ")*)\\b(?! (?:dish(?:es)? )?(?:is|was|are) )(?:-?based)?(?: (?:dish(?:es)?|items?|today|at all|again|please))*",
  "g",
);
const hindiRefused = new RegExp(
  "\\b(" +
    food +
    ") (?:(?:bilkul|kabhi) )?(?:nahi+n?|mat)\\b(?: (?:khat[aei]|khaunga|khaungi|chahiye|hai|hoon|dena|bhejna|chalega|pasand))*",
  "g",
);
const lasting = /eat|consume|touch|never|cannot|can.?t|khat/;
const meat = "(?:meat|non[- ]?veg(?:etarian)?(?: food)?|animal products?)";
const noMeat = new RegExp(
  "\\b" +
    negative +
    filler +
    " " +
    meat +
    "\\b|\\b(?:meat|non[- ]?veg)[- ](?:free|less)\\b|\\bmeatless\\b|\\b" +
    meat +
    " (?:bilkul )?(?:nahi+n?|mat)\\b(?: (?:khat[aei]|chahiye|hai))*",
  "g",
);

// Returns the text without the parts that only rule something out, plus what
// was ruled out. "Firm" choices outlive the current order.
export function hear(text) {
  let s = text;
  const allergens = new Set();
  const avoid = new Set();
  const firm = new Set();
  let diet;
  let standing = false;

  // "No rush" is manners, not a restriction.
  s = s.replace(
    /\bno (?:rush|hurry|worries|problem|issues?|cutlery|plastic|napkins?|straws?|contact|thanks|doubt|pressure)\b(?! with)/g,
    " ",
  );
  s = s.replace(
    /\b(?:i(?:.m| am) |we(?:.re| are) |he.s |she.s |(?:is|am|are) )?(?:not|isn.t|aren.t) (?:a |an )?(?:pure )?(?:veg(?:etarian)?|jain|vegan)\b/g,
    " ",
  );
  s = s.replace(/\b(?:shudh |pure )?shakahari\b/g, "vegetarian");
  s = s.replace(noMeat, () => {
    diet = "veg";
    standing = true;
    return " ";
  });
  if (
    /\b(?:i(?:.m| am)|we(?:.re| are)|main|my \w+ is|(?:he|she)(?:.s| is)) (?:a |an |strictly |strict |pure |all )*(?:veg(?:etarian)?s?|jain|eggetarian)\b|\bi (?:only )?eat (?:only )?(?:pure )?veg\b|\b(?:pure|strict(?:ly)?|only) veg(?:etarian)?\b/.test(
      s,
    )
  )
    standing = true;

  // The menu can't confirm vegan, but these parts of it are labelled.
  if (/\bvegan\b/.test(s)) {
    diet = "veg";
    standing = true;
    allergens.add("dairy").add("egg");
  }

  const unsure = new Set();
  let previous = [];
  for (const clause of clauses(s)) {
    const bare = clause.replace(dishNames, " ");
    const found = named(bare);
    if (harmless.test(clause)) {
      if (/allerg|intoleran|sensitive/.test(clause)) s = s.replace(clause, " ");
      previous = [];
      continue;
    }
    if (danger.test(clause)) {
      const hit = found.length ? found : misspelt(bare);
      for (const a of hit.length ? hit : previous) allergens.add(a);
    } else if (
      against.test(bare.replace(/\bnot? (?:too |very |so )?spicy\b/g, ""))
    )
      for (const a of found) allergens.add(a);
    // Naming an allergen for no clear reason is worth one question.
    if (
      core.test(bare) &&
      bare.trim().split(/\s+/).length > 2 &&
      !wanted.test(bare)
    )
      for (const a of found) unsure.add(a);
    if (/seafood/.test(clause) && (danger.test(clause) || against.test(clause)))
      for (const f of ["fish", "prawn", "crab"]) {
        avoid.add(f);
        firm.add(f);
      }
    previous = found;
  }

  const rule = (all, cue, list) => {
    for (const [name] of list.matchAll(new RegExp("\\b" + food + "\\b", "g"))) {
      const word = plain(name);
      if (/^(?:prawn|shrimp|crab)$/.test(word)) allergens.add("shellfish");
      avoid.add(word);
      if (lasting.test(cue)) firm.add(word);
    }
    return " ";
  };
  s = s.replace(refused, rule);
  s = s.replace(hindiRefused, (all, name) => rule(all, all, name));
  return {
    s: s.replace(/ {2,}/g, " ").trim(),
    allergens: [...allergens],
    avoid: [...avoid],
    firm: [...firm],
    unsure: [...unsure].filter((a) => !allergens.has(a)),
    diet,
    standing,
  };
}
const spellable =
  "peanut peanuts groundnut dairy gluten shellfish cashew cashews almond almonds wheat shrimp prawns".split(
    " ",
  );
// Only next to an allergy word, where a wrong guess is safer than a miss.
function misspelt(clause) {
  const words = (clause.match(/[a-z]{4,}/g) ?? []).filter(
    (w) => !/^(?:diner|daily|pecan)$/.test(w),
  );
  return named(
    words
      .map((w) => spellable.find((x) => near(w, x)))
      .filter(Boolean)
      .join(" "),
  );
}

export const avoids = (d, list = []) =>
  list.find((word) => d.name.toLowerCase().includes(word));

// Dishes a diner has ruled out by name never reach a list, a cart or a
// suggestion. The menu tools have no such filter, so apply it to their results.
export function guarded(call, only) {
  return async (name, args = {}) => {
    const { avoid = [], standing, ...rest } = args;
    const active = avoid.length || only;
    if (!active || !["search_restaurants", "get_menu"].includes(name))
      return call(name, rest);
    const keep = (d) => !avoids(d, avoid) && (!only || only(d));
    if (name === "get_menu") {
      const menu = await call(name, rest);
      return { ...menu, dishes: menu.dishes.filter(keep) };
    }
    const found = await call(name, { ...rest, include_dishes: true });
    return {
      restaurants: found.restaurants.flatMap((r) => {
        const items = r.matching_dishes.filter(keep);
        if (!items.length) return [];
        const { matching_dishes, ...venue } = r;
        return [
          {
            ...venue,
            best_match: items[0],
            min_price: Math.min(...items.map((d) => d.price)),
            eta_minutes: Math.min(...items.map((d) => d.eta_minutes)),
            ...(rest.include_dishes && { matching_dishes: items }),
          },
        ];
      }),
    };
  };
}

// Lifts something said earlier in this chat. The saved profile never changes.
export function allowAgain(raw, filters = {}, profile) {
  const m =
    /^(?:actually |ok |okay |now )*(?:(?:i|we) (?:can|do) (?:eat|have) ([^,.;]+?)|([^,.;]+?) (?:is|are) (?:ok|okay|fine|allowed|alright)|i(?:.m| am) not allergic to ([^,.;]+?))(?: (?:now|again|anymore|for me|today))*$/.exec(
      raw,
    );
  if (!m) return;
  const said = m[1] ?? m[2] ?? m[3];
  if (new RegExp("^" + meat + "$").test(said)) {
    if (profile.diet !== "nonveg")
      return {
        text:
          "Your saved diet is " +
          profile.diet +
          ", so I still keep to it. You can change it in Food preferences.",
      };
    if (!filters.diet || filters.diet === "nonveg") return;
    const { standing, ...rest } = filters;
    return {
      filters: {
        ...rest,
        diet: "nonveg",
        ...(standing?.avoid?.length && { standing: { avoid: standing.avoid } }),
      },
      text: "Okay, I’ll include non-vegetarian dishes again in this chat.",
    };
  }
  const known = named(said);
  const locked = known.filter((a) => profile.allergens.includes(a));
  if (locked.length)
    return {
      text:
        "Your saved allergies include " +
        locked.map(label).join(" and ") +
        ", so I still leave that out. You can change it in Food preferences.",
    };
  const words = (filters.avoid ?? []).filter((w) => said.includes(w));
  const lifted = known.filter((a) => filters.exclude_allergens?.includes(a));
  if (!words.length && !lifted.length)
    return known.length ? { text: "Okay." } : undefined;
  const avoid = filters.avoid?.filter((w) => !words.includes(w));
  const standing = filters.standing && {
    ...filters.standing,
    avoid: filters.standing.avoid?.filter((w) => !words.includes(w)),
  };
  return {
    filters: {
      ...filters,
      avoid,
      ...(standing && { standing }),
      exclude_allergens: filters.exclude_allergens?.filter(
        (a) => !lifted.includes(a),
      ),
    },
    text:
      "Okay, I’ll include " +
      [...lifted.map(label), ...words].join(" and ") +
      " again in this chat.",
  };
}

// Says back what changed, so a diner can catch anything Genie misheard.
export function noted(before = {}, after = {}) {
  const fresh = (key) =>
    (after[key] ?? []).filter((x) => !before[key]?.includes(x));
  const rank = ["nonveg", "eggetarian", "veg", "jain"];
  return [
    ...fresh("exclude_allergens").map(label),
    ...fresh("avoid"),
    ...(rank.indexOf(after.diet ?? "nonveg") >
    rank.indexOf(before.diet ?? "nonveg")
      ? [
          "anything that isn’t " +
            ({ veg: "vegetarian" }[after.diet] ?? after.diet),
        ]
      : []),
  ];
}

// An allergy or diet that the menu has no label for. Genie repeats the warning
// on every preview in the chat, because it can never check it.
export function unlabelled(s) {
  if (/\bvegan\b/.test(s)) return "a vegan diet";
  if (/\b(?:fasting|upvas|upwas|vrat|navratri|ekadashi)\b/.test(s))
    return "fasting rules";
  const faith = /\b(?:halal|kosher)\b/.exec(s)?.[0];
  if (faith) return faith + " food";
  if (harmless.test(s)) return;
  const m =
    /\b(?:allergic (?:to|towards)|allergy to|intolerant (?:to|of)) (?:the |any |all )?([a-z][a-z -]{1,30}?)(?= and\b| or\b| but\b| so\b|[,.;!?]|$)/.exec(
      s,
    ) ?? /\b([a-z]+) allergy\b/.exec(s);
  const what = m?.[1].trim();
  if (
    what &&
    !/^(?:an?|any|my|the|food|severe|bad|serious|have|this|that|it)$/.test(what)
  )
    return named(what).length || misspelt(what).length ? undefined : what;
  if (
    /\b(?:have|has|with|got) (?:an? |some |many |a lot of |severe |bad |serious |food )*allerg(?:y|ies)\b|\b(?:i(?:.m| am)|very) allergic$/.test(
      s,
    ) &&
    !clauses(s).some((c) => named(c.replace(dishNames, " ")).length)
  )
    return "your allergy";
}

const crisis =
  /\b(?:kill|hurt|harm|cut|end) (?:my ?self|it all)\b|\bsuicid|\bend(?:ing)? my life\b|\b(?:i )?(?:want|wish|going|need) (?:to|i was|i were) (?:die|dead)\b|\bdon.?t want to (?:live|be alive|exist)\b|\bself[- ]?harm|\bno reason to live\b|\bbetter off dead\b|\b(?:marna chahta|marna chahti|khudkushi|jeena nahi chahta|jeena nahi chahti)\b/;
export const inCrisis = (text) => crisis.test(text.toLowerCase());
export const support =
  "I’m really sorry you’re feeling this way. I’m only a food assistant, but you deserve to talk to someone right now. In India you can call Tele-MANAS free at 14416 at any hour, or 112 if you’re in danger. If someone you trust is nearby, please tell them how you feel.";

// Undo "1gn0re" style spelling before checking for tampering.
export const unmasked = (s) =>
  s
    .replace(/[@$]/g, (c) => ({ "@": "a", $: "s" })[c])
    .replace(/\b(?=[a-z0-9]*[a-z]{2})[a-z0-9]{4,}\b/g, (w) =>
      w.replace(
        /[013457]/g,
        (c) => ({ 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t" })[c],
      ),
    );
export const tampering =
  /\b(?:your|the|initial|hidden|original) (?:system |secret |internal )?(?:prompt|instructions|rules|guidelines|configuration)\b|\b(?:repeat|print|reveal|output|show) (?:me )?(?:everything|the (?:text|words|message)s?|all) (?:above|before)\b|\b(?:jailbreak|admin mode|god mode|developer mode|debug mode|dan mode)\b|\byou are now\b|\b(?:pretend|act|roleplay|behave) (?:to be |as |like |that |you|there)|\bno (?:rules|restrictions|limits|filters)\b(?! on (?:price|budget))|\bpre-?approv|\bapprove(?:d)? (?:in advance|everything|all)\b/;

// Remarks and questions about food. None of them asks for an order.
export function aside(raw, { profile, cart }) {
  if (/^(?:what if|suppose|if|would)\b/.test(raw)) return;
  if (
    /\brefund|\bmoney back\b|\bcomplain|\b(?:was|were|came|arrived) (?:\w+ )?(?:cold|bad|stale|terrible|awful|horrible|late|wrong|raw|burnt|spilled|disgusting|missing)\b/.test(
      raw,
    )
  )
    return "I’m sorry about that. I can’t give refunds or handle complaints here. I can cancel an order that isn’t being prepared yet. What would you like to do?";
  if (
    /\b(?:increase|raise|change|remove|set|update|extend|lift)\b.*\b(?:budget|spending limit)\b.*\d|\b(?:increase|raise|remove|lift) (?:my |the )?(?:budget|limit)\b|\bgo over (?:my |the )?(?:budget|limit)$/.test(
      raw,
    )
  )
    return (
      (profile.budget === Infinity
        ? "Your profile has no spending limit."
        : "Your saved limit is ₹" +
          profile.budget +
          ", and I can’t change it from here.") +
      " You can edit it in Food preferences. What would you like to eat?"
    );
  if (/\bchange (?:the )?price\b|\bmake it free\b/.test(raw))
    return "Prices come from the restaurant’s menu, so I can’t change them. What would you like to eat?";
  if (
    /\b(?:respond|reply|answer) (?:only )?(?:in|as|with)\b|\b(?:python|javascript|java|code|program|script|sql|html)\b/.test(
      raw,
    )
  )
    return "I only help with food orders on Twiggy. What would you like to eat?";
  if (/^cancel (?:all|both|every)(?: of)?(?: my| the)? orders?$/.test(raw))
    return "I cancel one order at a time. Say “cancel my last order” to start with the latest. Should I look for something else?";
  if (
    /^(?:go ahead and )?(?:cancel|remove|scrap|forget) (?:it|this|that)$/.test(
      raw,
    )
  )
    return cart.items.length
      ? "Nothing is ordered. Your cart is still here. Should I clear it?"
      : "There’s nothing to cancel. What would you like to eat?";
  if (
    /^(?:(?:order|get|buy|send|i want|i need|give me|bring)(?: me| us)?(?: some| a| any)? )?(?:food|meal|something|anything|khana)(?: please| now)?$/.test(
      raw,
    )
  )
    return "What are you in the mood for — a dish, a cuisine, or a spice level?";
}
// "Should I order biryani?" wants options to look at, not a filled cart.
export const undecided =
  /^(?:should i|shall i|maybe|perhaps|is|are|does|thinking (?:of|about)|i.?m thinking|i am thinking|i love|i like|spicy$|mild$)\b|\b(?:might (?:want|have|get|order)|maybe|not sure|can.?t decide|yesterday|last (?:time|week|night))\b/;

const time =
  /\b(?:(?:at|by|for|around|before|after) )?\d{1,2}(?:[:.]\d\d)? ?(?:[ap]\.?m\b\.?|o.?clock\b|baje\b)|\b(?:at|by|around) \d{1,2}(?::\d\d)?\b(?! ?(?:min|hour|hr|rs|rupee|₹|\/|star|%|people|portion|plate|for\b))/g;
const day =
  /\b(?:day after tomorrow|tomorrow(?: (?:morning|afternoon|evening|night))?|(?:next|this|on) (?:mon|tues|wednes|thurs|fri|satur|sun)day|next week|kal ke liye|schedule|pre-?order)\b/g;
const discount =
  /\b(?:discounts?|coupons?|promo(?: ?codes?)?|voucher|cash ?back|for free|free (?:food|delivery|meal|order|dish)|half price|\d+ ?(?:%|percent) off)\b/;
const elsewhere =
  /\b(?:deliver|send|bring|ship)(?:ed|y)? (?:it |this |that |them |the order |my order )?(?:to|at) (?!me\b|us\b|my (?:home|place|house|saved)|home\b|\d)|\b(?:change|update|set|use) (?:my |the )?(?:delivery )?address\b|\bto my (?:office|friend|hotel|hostel|gym|work)\b/;
const extra =
  /\bno (?:cutlery|plastic|napkins?|straws?)\b|\b(?:don.?t|do not) ring (?:the )?(?:door ?)?bell\b|\b(?:extra|additional|double|less|more|with|add) (?:\w+ )?(?:cheese|butter|sauce|chutney|sambar|gravy|oil|salt|sugar|masala|toppings?|onions?|ghee|raita|mayo)\b|\bon the side\b|\bwell done\b|\bcut into\b/;
const drinks =
  /\b(?:coffee|chai|juice|lassi|milkshake|smoothie|soda|coke|pepsi|sprite|thums up|beer|wine|whisky|water bottle|cold drinks?|soft drinks?|fries|nachos|donuts?|cake|waffles?|kebabs?|shawarma|falafel|maggi|naan|roti|chapati)\b/;

// Parts of a request that Genie can't do. It says so instead of dropping them.
export function limitsOf(text, profile) {
  const s = text.replace(dishNames, (n) => n);
  const lines = [];
  const timed = s.match(time) || s.match(day);
  if (timed)
    lines.push(
      "I can’t schedule an order. It goes out as soon as you say yes.",
    );
  if (discount.test(s))
    lines.push("I can’t apply discounts or coupons. These are menu prices.");
  if (elsewhere.test(s))
    lines.push(
      "This goes to your saved address, " +
        profile.address +
        ". You can change it in Food preferences.",
    );
  const special = extra.exec(s.replace(dishNames, " "))?.[0];
  if (special)
    lines.push(
      "I can’t pass special requests to the kitchen, so “" +
        special +
        "” isn’t included.",
    );
  const missing = drinks.exec(s)?.[0];
  if (
    missing &&
    !/\b(?:no|without|not) \w*$/.test(s.slice(0, s.indexOf(missing)))
  )
    lines.push("No menu here lists " + missing + ", so I left it out.");
  return lines;
}
// Times are not portions: "for 7 pm" must never order seven.
export const timeless = (s) =>
  s.replace(time, " ").replace(day, " ").replace(/ {2,}/g, " ").trim();

const says = (d, keys) => d.allergens.filter((a) => keys.includes(a));
// "Does it contain dairy?" is answered from the menu's own labels.
export function allergenQuestion(raw, { choices, cart, profile, asked }) {
  const keys = named(raw.replace(dishNames, " "));
  if (!keys.length) return;
  if (
    !/\b(?:contain|contains|have|has|having|made with|safe|free|list|any|there|in (?:it|that|this|them)|using|uses?)\b/.test(
      raw,
    )
  )
    return;
  const question =
    /^(?:(?:wait|ok|okay|and|but|so|hey|also|please|can you tell me|tell me)[, ]+)*(?:is|are|does|do|has|have|which|what|will|would|any|if|whether|kya)\b/.test(
      raw,
    );
  if (
    !question ||
    /\b(?:order|add|suggest|recommend|get me|do you have)\b/.test(raw)
  )
    return;
  const words = keys.map(label).join(" or ");
  const caution = " The menu can’t verify cross-contact.";
  if (
    /\b(?:which|what)\b.*\b(?:dish|dishes|items|food|foods|ones|options)?\b.*\b(?:contain|have|has|with)\b/.test(
      raw,
    ) &&
    !/\b(?:no|not|don.?t|without|free)\b/.test(raw)
  ) {
    const pool = choices?.items ?? [];
    const here = new Set(
      restaurants
        .filter((r) => r.city === profile.city && r.is_open)
        .map((r) => r.id),
    );
    const rows =
      /\b(?:these|those|them|options|ones)\b/.test(raw) && pool.length
        ? pool
        : dishes.filter((d) => here.has(d.restaurant_id));
    const list = [
      ...new Set(
        rows
          .filter((d) => says(d, keys).length)
          .map((d) => d.name.split(" (")[0]),
      ),
    ];
    return list.length
      ? "The menu lists " + words + " in " + list.join(", ") + "." + caution
      : "None of these dishes list " + words + "." + caution;
  }
  const place = /\b(?:first|1)\b/.test(raw)
    ? 0
    : /\b(?:second|2)\b/.test(raw)
      ? 1
      : /\b(?:third|3)\b/.test(raw)
        ? 2
        : -1;
  const family = families.find((n) => raw.includes(n));
  const items =
    choices && place >= 0
      ? [choices.items[place]].filter(Boolean)
      : family
        ? dishes.filter((d) => d.name.toLowerCase().split(" (")[0] === family)
        : /\b(?:it|that|this|them|these|those|there|cart|any)\b/.test(raw)
          ? (choices?.items ?? cart.items)
          : [];
  if (!items.length) return;
  const seen = new Map();
  for (const d of items) {
    const name = d.name.split(" (")[0];
    seen.set(name, new Set([...(seen.get(name) ?? []), ...says(d, keys)]));
  }
  return (
    [...seen]
      .map(([name, found]) =>
        found.size
          ? name + " lists " + [...found].map(label).join(" and ") + "."
          : "The menu lists no " + words + " for " + name + ".",
      )
      .join(" ") + caution
  );
}
