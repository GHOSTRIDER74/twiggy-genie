// Puts everyday wording into the plain English that the parser reads: limits
// written after the number, Roman Hinglish and misspelt dishes. It never adds a
// "yes" that the diner did not say.
import { command } from "./commands.js";
import { dishes, restaurants } from "./catalog.js";

const menuWords = new Set(
  [...dishes.map((d) => d.name), ...restaurants.map((r) => r.cuisine)]
    .join(" ")
    .toLowerCase()
    .match(/[a-z]+/g),
);
const foods = [...menuWords]
  .filter((w) => !["large", "regular", "special", "combo"].includes(w))
  .concat("plate", "portion", "pizza", "burger", "samosa", "momos", "thali")
  .join("|");

const digits = {
  ek: 1,
  do: 2,
  teen: 3,
  char: 4,
  chaar: 4,
  paanch: 5,
  panch: 5,
  chhe: 6,
  che: 6,
  saat: 7,
  aath: 8,
  nau: 9,
  das: 10,
};
const english = {
  one: 1,
  a: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};
const any = (words) => "(" + Object.keys(words).join("|") + ")";
const rule = (pattern, value) => [new RegExp(pattern, "g"), value];
const money = "(?:₹|rs\\.?|inr|rupees?|rupa(?:y|ye|ya|iye|iya)|bucks)";
const give =
  "(?:mangwa ?(?:do|dijiye|dena)|mangwao|mang(?:a|wa) lo|mangao|bhej ?(?:do|dijiye|dena)|bhejo|de ?(?:do|dijiye|dena)|khila ?(?:do|de)|la ?do|order kar(?:na hai|ni hai))";
const dairy =
  "(?:cheese|butter|curd|yogh?urt|ghee|cream|malai|dahi|makhan|lactose)";

const tens = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const teens = {
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
};
const ones = Object.fromEntries(
  Object.entries(english).filter(([word]) => word !== "a"),
);
const amounts = [
  // Reading "twenty dosas" as one would be a wrong order.
  rule("\\b" + any(tens) + "[ -]" + any(ones) + "\\b", (_, t, n) =>
    String(tens[t] + ones[n]),
  ),
  rule("(?<!hundred and |hundred )\\b" + any(tens) + "\\b", (_, t) =>
    String(tens[t]),
  ),
  rule("\\b" + any(teens) + "\\b", (_, n) => String(teens[n])),
  rule(
    "\\b(?:a )?(?:million|lakh|crore|thousands of|hundreds of)\\b(?: of)?",
    "1000",
  ),
  rule("\\ba (?:couple|pair) (?=(?:" + foods + ")s?\\b)", "2 "),
  // "Dosa twice" is two portions. "I confirm twice" is not.
  rule("\\b(" + foods + ") (?:twice|two times)\\b", "$1 2 portions"),
  rule("\\b(" + foods + ") (?:thrice|three times)\\b", "$1 3 portions"),
  rule(
    "\\b(?:don.?t|do not|never|can.?t|cannot|not|without)(?: \\w+){0,4}? (?:spend|spending|go|going|pay|paying|cost|costing)(?: \\w+)? (?:over|above|more than|beyond|past) (?=" +
      money +
      "? ?\\d)",
    "under ",
  ),
  rule("\\b(?:half (?:an )?(?:hour|hr)|aadh[ae] ghant[ae])\\b", "30 minutes"),
  rule("\\b(?:a )?quarter (?:of )?an hour\\b", "15 minutes"),
  rule("(\\d+(?:\\.\\d+)?) ?k\\b(?! ?cal)", (_, n) => String(n * 1000)),
  rule(any(english) + " (?:hundred and|hundred) fifty\\b", (_, n) =>
    String(english[n] * 100 + 50),
  ),
  rule(any(english) + " hundred\\b", (_, n) => String(english[n] * 100)),
  rule(any(english) + " thousand\\b", (_, n) => String(english[n] * 1000)),
  rule("(?<!\\d |\\d)\\b(hundred|thousand)\\b(?! percent)", (_, n) =>
    n === "hundred" ? "100" : "1000",
  ),
  rule("\\bdedh sau\\b", "150"),
  rule("\\b(?:dhai|adhai) sau\\b", "250"),
  rule("\\b" + any(digits) + " sau\\b", (_, n) => String(digits[n] * 100)),
  rule("\\b" + any(digits) + " (?:hazaa?r|hajaa?r)\\b", (_, n) =>
    String(digits[n] * 1000),
  ),
  rule("(\\d) (?:ek )?ghant[ae]\\b|\\bek ghant[ae]\\b", (_, n) =>
    String((n ?? 1) * 60 + " minutes"),
  ),
  rule("\\b(?:an|1|one) (?:hour|hr)\\b", "60 minutes"),
  rule("\\b(\\d+) (?:hours|hrs)\\b", (_, n) => n * 60 + " minutes"),
  // A star rating is not a number of portions.
  rule(
    "(?:at least |minimum |min )?([1-5](?:\\.\\d)?) ?\\+? ?-?stars?\\b(?: (?:and|or) (?:above|more|up|higher))?(?: rated)?",
    "rated $1",
  ),
  // A range or a limit after the number still sets the most to spend.
  rule(
    "\\b(?:between )?" +
      money +
      "? ?(\\d{2,}) ?(?:-|–|to|and) ?" +
      money +
      "? ?(\\d{2,})\\b(?! ?(?:min|minute|people|portions?))",
    (all, low, high) => (Number(high) > Number(low) ? " under " + high : all),
  ),
  rule(
    "\\b(?:not |no |nothing )(?:above|over|more than|higher than|exceeding|beyond) (?=" +
      money +
      "? ?\\d)",
    "under ",
  ),
  rule(
    "\\b(?:max(?:imum)?|budget|cheaper than|limit(?:ed)? to|up ?to|keep it (?:to|at|under))(?: of| is|'s| ?[:=-])? ?(?=" +
      money +
      "? ?\\d)",
    "under ",
  ),
  rule(
    "(?:\\bfor )?(?:₹|\\brs\\.?|\\binr)? ?\\b(\\d+) ?" +
      money +
      "? ?(?:tak\\b|max(?:imum)?\\b|or (?:less|under|below)\\b|and (?:under|below)\\b|budget\\b|tops\\b|ke (?:neeche|niche|andar)\\b|(?:se )?andar\\b|se (?:kam|neeche|niche)\\b|se (?:zyada|jyada|jyaada|upar) (?:ka |ki |ke )?(?:nahi|nahin|nai|mat)\\b)(?: hai)?",
    " under $1",
  ),
  rule("\\b(\\d+) ?" + money + " (?:mein|me|main|ka|ki|ke)\\b", "under $1"),
  rule("\\b(\\d{2,}) (?:mein|me)\\b", "under $1"),
  // "Dosa for 300" is a price, "for 12" is a headcount.
  rule(
    "\\b(?:for|in) (\\d{3,})\\b(?! ?(?:people|guests|portions|min))",
    "under $1",
  ),
  rule("\\bx ?(\\d+)\\b", "$1 portions"),
  rule("\\bfamily of ", "for "),
  rule("\\bfor for\\b", "for"),
  rule(
    "\\bfor (?:me|myself) and my (?:wife|husband|partner|mom|dad|sister|brother|roommate|flatmate)\\b",
    "for 2",
  ),
];

const allergies = [
  rule("\\blactose[- ]intoleran(?:t|ce)\\b", "avoid dairy"),
  rule("\\blactose[- ]free\\b", "dairy-free"),
  rule(
    "\\b(milk|dairy|gluten|wheat|egg|soy|nut|peanut)[- ]intoleran(?:t|ce)\\b",
    "avoid $1",
  ),
  rule("\\bc(?:o)?eliac(?: disease)?\\b", "avoid gluten"),
  rule("\\bkaju\\b", "cashew"),
  rule("\\bbadaam?\\b", "almond"),
  rule("\\bjhinga\\b", "prawn"),
  rule(
    "\\b(no|without|avoid|bina|skip|allergic to) " +
      dairy +
      "(?! (?:chicken|masala|paneer))\\b",
    "$1 dairy",
  ),
  rule("\\b" + dairy + " (?:mat|nahi|nahin)\\b", "no dairy"),
  rule("\\b" + dairy + "[- ](?:free|allergy)\\b", "dairy-free"),
];

const spoken = [
  rule("\\b(?:anything|everything) (?:but|except) veg\\b", "nonveg"),
  rule("\\b(?:and )?make it (?:fast|quick|quickly|snappy|asap)\\b", "quickly"),
  rule(
    "\\b(?:can.?t|cannot|don.?t|do not|doesn.?t|never|hates?|dislikes?|not)(?: (?:really|handle|eat|like|take|tolerate|want|do|a fan of|good with|too|very|much|any|so))+ (?:spic[ey]|heat|chill?i(?:es)?)(?: food| stuff| things)?\\b",
    "mild",
  ),
  rule("\\b(?:hates?|dislikes?) (?:spic[ey]|heat)(?: food)?\\b", "mild"),
  rule(
    "\\bspic[ey](?: food| stuff)? (?:upsets?|hurts?|burns?|bothers?|does.?n.t suit|doesn.t agree with)(?: (?:my|me|with|stomach|tummy|mouth|him|her))*",
    "mild",
  ),
  rule(
    "\\b(?:zyada |jyada |jyaada |bahut )?(?:teekha|tikha|teekhi|tikhi|mirchi?|spicy) (?:mat|na|nahi|nahin|nai)(?: (?:ho|hona|dena|bhejna|karna|chahiye|dalna|daalna|banana))*\\b",
    "mild",
  ),
  rule("\\b(?:halka phulka|halka sa)\\b", "halka"),
  rule("\\b(?:do|2) (?:logon?|log|jan[eo]) ke liye\\b", "for 2"),
  rule(
    "\\b" + any(digits) + " (?:logon?|log|jan[eo]) ke liye\\b",
    (_, n) => "for " + digits[n],
  ),
  rule("\\b(\\d+) (?:logon?|log|jan[eo]) ke liye\\b", "for $1"),
  rule(
    "(?<!\\b(?:how|what|why|where|which|you|we|they|i|let.?s|lets|us|to|i.ll|we.ll|gonna|just|can) )\\b" +
      any(digits) +
      " (?=(?:" +
      foods +
      ")\\b)",
    (_, n) => digits[n] + " ",
  ),
  rule("^(?:mujhe|muje|humko|hume|hamein|humein|mereko) ", ""),
  rule(
    "^(?:bhai|yaar|bhaiya|arre|are),? (?=(?:mera|meri|order|\\d|cart|haan|nahi))",
    "",
  ),
  rule("\\b(\\w+) ki jagah (\\w+)", "swap $1 for $2"),
  rule("\\bke saath\\b", "and"),
  rule("\\baur\\b", "and"),
  rule("\\b(?:sabse )?(?:sasta|sasti|saste)\\b", "cheapest"),
  rule("\\bsabse (?:accha|acha|achha|badhiya)\\b", "best rated"),
  rule("\\b(?:sabse )?jaldi(?: se| wala)?\\b", "fastest"),
  rule("\\bchatpata\\b", "street food"),
  rule("\\bnamkeen\\b", "snack"),
  rule("\\braat ka khana\\b", "dinner"),
  rule("\\b(?:dopahar|dophar) ka khana\\b", "lunch"),
  rule("\\bsubah ka nashta\\b", "breakfast"),
  rule(
    "^(?:please )?(?:give me|get me|order|send|i want|i(?:'|’)?ll have|can i (?:have|get)) (?:my|the) usual\\b",
    "my usual",
  ),
  rule(
    "^(?:please )?(?:(?:give me|get me|order(?: me)?|send|repeat|i want|i(?:'|’)?ll have|can i (?:have|get)) )?my (?:regular|favou?rite)(?: order)? (?=(?:from|at) )",
    "my regular orders ",
  ),
  rule("^(.+?) (?:dikhao|dikha ?do|dikhaiye|batao|bata ?do)$", "show $1"),
  rule("^(.+?) (?:hata|hatao|nikal|nikaal)(?: ?do)?$", "remove $1"),
  rule("^(?!order )(.*?\\S) " + give + "$", "order $1"),
];

// Whole messages only, so a longer sentence can never turn into a "yes".
const ji = "(?: (?:ji|bhai|yaar|please|na|hai))*";
const exact = [
  [
    "(?:haan|han|haa|ha|ji|ji haan|haan ji|hanji|bilkul)" +
      ji +
      "(?:,? (?:order )?(?:kar ?do|kardo|karo|kar ?dijiye|bhej ?do|mangwa ?do))?" +
      ji,
    "yes",
  ],
  [
    "(?:theek|thik|teek) hai,? (?:order )?(?:kar ?do|kardo|karo|bhej ?do|mangwa ?do)" +
      ji,
    "yes, place the order",
  ],
  ["confirm (?:kar ?do|karo|hai)|pakka", "confirm"],
  // One message is one approval, however often it says yes.
  [
    "y|(?:ok|okay),? (?:yes|place it|confirm|go ahead)|sure thing|let.?s go|ye[as]|ya|yess+|yup+|yes(?:,? yes)+|(?:yes|yeah),? (?:sure|thanks|thank you|do it|order it please|please (?:order|do|confirm)(?: it)?)|confirm (?:it|the order|my order|order|this order)(?: please)?",
    "yes",
  ],
  ["👍+|👌+|✅+", "ok"],
  [
    "👎+|❌+|🚫+|no,? (?:thanks|thank you)|don.?t|do not|wait|wait a (?:minute|sec|second|moment)|hold on|hang on|one (?:sec|second|minute|moment)|not (?:yet|now)|stop it|later|maybe later|bilkul (?:nahi|nahin|mat)|abhi nahi|ruko|ruk jao",
    "no",
  ],
  [
    "(?:place|send|make) (?:the |my )?order (?:now|right now|please)|order (?:it|this)(?: now)?",
    "place the order",
  ],
  ["(?:theek|thik|teek) hai" + ji, "ok"],
  [
    "(?:nahi|nahin|nai|na)(?:,? (?:bhai|yaar|chahiye|rehne ?do|rehne de|karo|abhi nahi|mat karo))*|rehne ?do|rehne de|jaane ?do|mat karo|order mat karo",
    "no",
  ],
  [
    "(?:mera |meri )?(?:last )?order (?:ko )?cancel (?:kar ?do|karo|karna hai|kar dijiye)|cancel (?:mera )?order(?: kar ?do| karo)?",
    "cancel my order",
  ],
  ["cancel (?:kar ?do|karo)", "cancel"],
  [
    "(?:mera |meri )?(?:order|khana|delivery) (?:kahan|kaha|kidhar|kab)(?: tak)? .*|(?:mera |meri )?(?:order|khana) (?:kahan|kaha|kidhar)|(?:mera )?order (?:ka )?status(?: kya hai)?|kab tak (?:aayega|ayega|pahunchega)",
    "track my order",
  ],
  [
    "(?:when|what time) (?:will|does|is) my (?:order|food) (?:arriv|com|get|be ).*|(?:where.?s|where is) my (?:food|delivery)|(?:is|has) my (?:order|food) .*|how long (?:until|till|before) my (?:order|food).*",
    "track my order",
  ],
  [
    "(?:mera |meri )?cart (?:dikhao|dikha ?do|batao|mein kya hai|me kya hai)",
    "show my cart",
  ],
  ["(?:mera )?cart (?:khali|saaf|clear|empty) (?:kar ?do|karo)", "clear cart"],
  [
    "how much is (?:my |the )(?:cart|total|bill|order)|(?:what(?:'s| is) )?(?:the |my )(?:total|bill)|(?:kitne ka hai|kitna hua|total kitna hai|total kitna hua|kitna paisa hua)",
    "what is my total",
  ],
  [
    "(?:add |get |order )?(2|3|4|5|two|three|four|five) more(?: of (?:it|that|those|them))?(?: please)?",
    "several",
  ],
  [
    "(?:ek|1|one) (?:aur|or) (?:add |daal |de |bhej |kar )?(?:do|karo|kardo|chahiye|dena)?|ek aur|(?:add |get |order )?(?:one|1) more(?: of (?:it|that|those|them))?(?: please)?|add another(?: one)?(?: please)?|another one(?: please)?",
    "add 1 more",
  ],
  [
    "(?:ek|1|one) (?:kam (?:kar ?do|karo)|hata ?do|less)|(?:remove|drop|take off) (?:just )?(?:one|1)(?: of (?:it|them|those))?(?: please)?",
    "remove 1",
  ],
  [
    any(digits) + " (?:aur|or)(?: (?:kar|de|bhej|add kar) ?do| chahiye)?",
    "more",
  ],
  ["order (?:kar ?do|kardo|karo|kar dijiye)" + ji, "place the order"],
  [any(digits) + " (?:hi )?(?:kar ?do|karo|rakho)", null],
  [
    "(?:please |can you |i (?:would|want to|would like to) |i(?:'|’)?d (?:like to )?)*(?:make (?:it|that|this|those|them|(?:that|the|my) order) (?:a )?double(?: (?:order|portions?|the order))?|double (?:it|that|this|those|them|(?:that|the|my) (?:order|quantity)))(?: please)?",
    "double it",
  ],
  [
    "(pehla|pehle|pahla|doosra|dusra|doosri|dusri|teesra|tisra|teesri)(?: wala| wali| option| number)*(?: (?:do|de ?do|bhej ?do|chahiye|order karo|kar ?do))?",
    null,
  ],
  [
    "(?:kuch )?(?:aur|dusra|doosra|dusre|doosre) (?:kuch )?(?:dikhao|dikha ?do|options?|batao)(?: dikhao)?|aur kya hai",
    "show more options",
  ],
  [
    "(?:please )?(?:give me|get me|order|i(?:'|’)?ll have|i want|i(?:'|’)?d like|can i (?:have|get)|repeat|send)? ?(?:my|the) usual(?: order)?(?: please| again)?|(?:hamesha|roz) wala(?: .*)?",
    "my usual",
  ],
  // "Order my favourite" means an earlier order, not a saved restaurant.
  [
    "(?:can you |could you |please )*(?:(?:give me|get me|order(?: me)?|i(?:'|’)?ll have|i want|i(?:'|’)?d like|can i (?:have|get)|repeat|send(?: me)?|show(?: me)?|list|what(?:'|’)?s|what (?:is|are|were)|tell me)(?: one of)? )(?:my|the) (?:most )?(?:regular|favou?rite|repeat(?:ed)?|ordered|frequent)s?(?: (?:orders?|meals?|foods?|ones?|things?|items?))?(?: please| again)?|my (?:regular|repeat(?:ed)?|frequent)s?(?: (?:orders?|meals?|foods?|ones?|things?|items?))?|my (?:most ordered|favou?rite) (?:orders?|meals?|foods?|ones?|things?|items?)|(?:mera|meri|mere) (?:favou?rite|regular|roz wala)(?: (?:order|khana))?(?: (?:karo|kar ?do|do|de ?do|mangwa ?do|bhej ?do|dikhao))?|what (?:have i|did i) (?:order(?:ed)?|usually order)(?: (?:before|previously|earlier|the most|most|last time|often))?|what do i order (?:the )?(?:most|often|usually)|(?:show (?:me )?)?my (?:previous|past|earlier|old) orders|(?:show (?:me )?)?my order history",
    "my regular orders",
  ],
  [
    "same (?:again|as last time|as before|order)(?: please)?|(?:order |get me )?the same(?: thing)?(?: again| as last time)|(?:repeat|reorder) (?:my |the )?(?:last|previous) order|wahi (?:dobara|phir se|firse)(?: .*)?|phir se wahi(?: .*)?",
    "reorder",
  ],
  [
    "(?:ok |okay |great,? |cool,? )?(?:thanks|thank you|thx|ty|shukriya|dhanyavaad|dhanyawad)(?: so much| a lot| genie| ji| bhai| yaar)*|(?:bye|goodbye|good night|see you)",
    "thanks",
  ],
].map(([pattern, value]) => [new RegExp("^(?:" + pattern + ")$"), value]);
const either = (rows) => "(?:" + rows.join("|") + ")";
// A clear go-ahead, however it is worded: "yeah, place the order". Every word has
// to fit, so a condition, a time, a change or a "no" is never read as approval.
const said = either([
  "yes|yeah|yea|yep|yup|ya|yah|sure(?: thing)?|absolutely|definitely|certainly",
  "of course|(?:i )?confirm(?:ed)?|go ahead|go for it|proceed|haan|hanji|bilkul",
]);
const wish = either([
  "i (?:want|would like|wish) (?:you )?to|i(?:'|’)?d like (?:you )?to|i(?:'|’)?ll",
  "i wanna|let(?:'|’)?s|let us|(?:can|could|would) (?:you|we)",
  "you (?:can|may)|go (?:ahead|on) and|kindly|please|just|now",
]);
const thing = either([
  "it|this|that|them|these|those|(?:it|them|this|that) all",
  "(?:the |my |this |that |our )?(?:whole |group )?order",
]);
const act = either([
  "(?:place|confirm|book|buy|send|submit|complete|finali[sz]e) " + thing,
  "order (?:it|this|that|them|these|those|now|(?:the|my) order)|do it",
  "put (?:it|the order) through",
  "(?:proceed|go ahead|continue) with " + thing,
]);
// Words that agree without approving anything by themselves.
const filler = either([
  "ok|okay|alright|all right|perfect|great|cool|fine|nice|good|awesome|thanks",
  "thank you|please|now|right now|right away|immediately|asap|for me|for us|then",
  "so|and|just|well|um+|uh+|hm+|oh|genie|hey|sir|ma(?:'|’)?am|madam|bro|bhai|ji|yaar",
  "(?:it |that |this |all )?(?:looks|sounds) (?:good|great|perfect|fine|right)",
  "that(?:'|’)?s (?:it|all|fine|good|great|perfect|right|correct|the one)",
  "correct|exactly|it is|i do|that one|it(?:'|’)?s (?:ok|okay|fine|good|correct|right|perfect)",
  "that (?:is|will be) (?:it|all|fine|good|great|perfect|right|correct)|that works",
  "i(?:'|’)?m sure|i am sure|i want (?:it|this|that)|i(?:'|’)?ll (?:take|have) (?:it|this|that)",
]);
const goAhead = new RegExp(
  `^(?:${filler} )*(?:(?:${wish} )*${act}|${said})` +
    `(?: (?:${filler}|${said}|(?:${wish} )*${act}))*$`,
);
const ordering = new RegExp(`\\b${act}(?= |$)`);
// "order" names the order itself. "yes" only agrees, so it needs a live preview.
export function agreed(text) {
  if (text.includes("?")) return;
  const s = text
    .toLowerCase()
    .replace(/[.,!;:\u2026\u2013\u2014-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // Speech repeats or swaps a word: "place the place order", "please the order".
    .replace(/\b(\w+(?: \w+)?)(?: \1\b)+/g, "$1")
    .replace(
      /\b(?:place|plays?|please) (the|my|this|that) (?:place )?order\b/g,
      "place $1 order",
    )
    .replace(/\b(place|confirm) (the|my|this|that|it) \1\b/g, "$1 $2")
    .replace(
      /^((?:yes|yeah|yep|yup|sure|haan)(?: (?:please|just|go ahead and))*) placed?(?: (?:an?|the|my))?(?: order)?(?! (?:it|this|that|them|these|those|the|my|our|whole|group|order)(?: |$))(?= |$)/,
      "$1 place it",
    )
    // "Go ahead and order please" and "yes, order" leave out the "it".
    .replace(
      /\b(and|yes|yeah|yep|sure|please) order(?! (?:it|this|that|them|these|those|now)(?: |$))(?= |$)/g,
      "$1 order it",
    );
  if (s.length > 120 || !goAhead.test(s)) return;
  return ordering.test(s) ? "order" : "yes";
}

const nth = { p: "first", d: "second", t: "third" };

// Everyday words that sit one letter away from a menu word.
const common = new Set(
  "mustard mutter hyderabad places spice spicy spices price prices prince being bring cheese chilled filter roasted toasted butler batter better bitter button cotton salads salty meals master cream creamy custom customer desert desserts milky chilli chilly grill grilled healthy health indian india northern southern streets stream chinese china south north dishes".split(
    " ",
  ),
);
const spellings = [
  rule(
    "\\bb[iye]?r[iy]?y?an+[iy]s?\\b|\\bbiriyan(?:i|is)\\b|\\bbiriani\\b",
    "biryani",
  ),
  rule("\\bch(?:i|e)c?ke?a?n\\b|\\bchikken\\b|\\bchickn\\b", "chicken"),
  rule("\\bpan+[ei]+r\\b", "paneer"),
  rule("\\b(?:doza|dhosa|dosai|dosha)s?\\b", "dosa"),
  rule("\\b(?:noodels?|nudles?|noodals?)\\b", "noodles"),
  rule("\\b(?:wada|vadai|wadas|vadas)\\b", "vada"),
  rule("\\b(?:golgappa|gol gappa|puchka|panipuri)s?\\b", "pani puri"),
  rule("\\bchilly\\b", "chilli"),
  rule("\\bdaal\\b(?! do| dijiye)", "dal"),
  rule("\\bparantha|paratha?s\\b", "paratha"),
  rule("\\bsandwhich\\b", "sandwich"),
  rule("\\bvegeterian|vegitarian\\b", "vegetarian"),
];

// Dishes people ask for by name that this catalogue does not sell. Saying so is
// more honest than serving "Kadai Paneer" to someone who asked for paneer tikka.
const families = new Set(
  dishes.map((d) => d.name.toLowerCase().split(" (")[0]),
);
const unlisted = new RegExp(
  "\\b(?:" +
    [
      "(?:paneer|chicken|fish|mushroom|soya) tikka(?: masala)?(?! salad)",
      "(?:tandoori|chilli|lemon|garlic|honey|afghani|handi) chicken",
      "chicken (?:65|korma|curry|lollipop|chettinad curry|momos?|soup|wings|sandwich|burger)",
      "(?:palak|matar|mutter|shahi|malai|tawa|achari) paneer",
      "paneer (?:65|bhurji|pakoda|roll|kathi roll|korma|dosa|paratha)",
      "(?:rava|plain|onion|paper|ghee|set|neer|cheese|podi|egg) dosa",
      "(?:rava|podi|button|fried) idli",
      "(?:fish|prawn|crab|jackfruit) biryani",
      "(?:egg|mutton|fish|mushroom) curry",
      "(?:gobi|paneer|mooli|methi) paratha",
      "(?:veg|chicken|prawn|singapore) fried rice",
      "(?:chicken|egg|singapore|schezwan) noodles",
      "(?:dal tadka|dal fry|curd rice|tomato rice|coconut rice)",
    ].join("|") +
    ")\\b",
);
export function unlistedDish(text) {
  const name = unlisted.exec(text)?.[0];
  if (name && !families.has(name)) return name;
}

// Phones set to Hindi write speech in Devanagari. Unknown words are kept, so
// Genie asks instead of guessing.
const hindi = Object.fromEntries(
  `मसाला masala|डोसा dosa|दोसा dosa|डोसे dosa|इडली idli|सांभर sambar|सांबर sambar|वड़ा vada|वडा vada|पाव pav|भाजी bhaji|पनीर paneer|चिकन chicken|मटन mutton|बिरयानी biryani|बिरियानी biryani|दाल dal|मखनी makhani|छोले chole|भटूरे bhature|पराठा paratha|आलू aloo|चावल rice|नूडल्स noodles|थाली thali|गुलाब gulab|जामुन jamun|रसमलाई rasmalai|पानी pani|पूरी puri|पुरी puri|चाट chaat|अंडा anda|अंडे anda|मछली fish|मीठा meetha|तीखा teekha|हल्का halka|खाना khana|नाश्ता nashta|कुछ kuch|मुझे mujhe|चाहिए chahiye|चाहिये chahiye|भेज bhej|भेजो bhejo|मंगवा mangwa|दिखाओ dikhao|दो do|एक ek|तीन teen|चार char|पांच paanch|पाँच paanch|और aur|या ya|हाँ haan|हां haan|हा haan|जी ji|नहीं nahi|नही nahi|मत mat|कर kar|करो karo|ऑर्डर order|आर्डर order|मेरा mera|कहाँ kahan|कहां kahan|है hai|हैं hai|कैंसल cancel|कैंसिल cancel|रुपये rupaye|रुपए rupaye|तक tak|के ke|का ka|की ki|से se|कम kam|ज़्यादा zyada|ज्यादा zyada|अंदर andar|बिना bina|मूंगफली mungfali|दूध doodh|एलर्जी allergy|सस्ता sasta|जल्दी jaldi|सबसे sabse|मिनट minute|में mein|लोगों logon|लिए liye|सौ sau|वाला wala|पहला pehla|दूसरा doosra|तीसरा teesra|थैंक्यू thanks|धन्यवाद thanks`
    .split("|")
    .map((pair) => pair.normalize("NFKC").split(" ")),
);
const roman = (s) =>
  /[\u0900-\u097F]/.test(s)
    ? s
        .replace(/।/g, ".")
        .replace(/[\u0966-\u096F]/g, (d) => d.charCodeAt(0) - 0x966)
        .replace(/[\u0900-\u097F]+/g, (w) => hindi[w] ?? w)
    : s;

const long = [...menuWords].filter((w) => w.length >= 6);
// One missing, extra, swapped or wrong letter.
export function near(a, b) {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.slice(i + 1) === b.slice(i + 1)) return true;
  if (a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i))
    return true;
  return (
    a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2)
  );
}
function spell(word) {
  if (menuWords.has(word) || common.has(word)) return word;
  // A plural is not a misspelling. Mustard is an allergen, never custard.
  if (word.endsWith("s") && menuWords.has(word.slice(0, -1))) return word;
  const found = long.filter((w) => near(word, w));
  return found.length === 1 ? found[0] : word;
}

const venues = new RegExp(
  "\\b(?:" + restaurants.map((r) => r.name.toLowerCase()).join("|") + ")\\b",
  "g",
);
// "Dragon Hub 67" holds a number that is not a price.
function apply(s, rules) {
  const names = [];
  const masked = s.replace(venues, (name) => "\u0001" + (names.push(name), ""));
  return rules
    .reduce((text, [pattern, value]) => text.replace(pattern, value), masked)
    .replace(/\u0001/g, () => names.shift())
    .replace(/ {2,}/g, " ")
    .trim();
}

// Limits and exclusions are read the same way wherever text is parsed.
export function limits(s) {
  return apply(apply(s, amounts), allergies);
}

export function plainly(text) {
  const s = roman(text.normalize("NFKC"))
    .replace(/[\u200B-\u200D\uFEFF\uFE0F]|\uD83C[\uDFFB-\uDFFF]/g, "")
    .toLowerCase()
    // "d a i r y" and "dairyyy" still name an allergen.
    .replace(/\b(?:[a-z] ){3,}[a-z]\b/g, (w) => w.replaceAll(" ", ""))
    .replace(/([a-z])\1{2,}/g, "$1")
    .trim()
    .replace(/\s+/g, " ");
  const whole = s.replace(/[.!?]+$/, "");
  for (const [pattern, value] of exact) {
    const m = pattern.exec(whole);
    if (!m) continue;
    if (value === "several") return "add " + (english[m[1]] ?? m[1]) + " more";
    if (value === "more") return "add " + digits[m[1]] + " more";
    if (value) return value;
    if (m[1] in digits) return "make it " + digits[m[1]];
    return "the " + nth[m[1][0]] + " one";
  }
  const known = command(whole);
  if (known) return known;
  const spelt = apply(s, spellings).replace(/[a-z]{6,}/g, spell);
  return apply(limits(spelt), spoken);
}
