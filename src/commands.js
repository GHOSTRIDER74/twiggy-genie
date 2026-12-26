// Commands that a diner wraps in polite or spoken words. "I would like to order
// my usual" and "okay, can you show me my cart please" are still commands, so
// the words around them are allowed here once, instead of in every command.
// The whole message has to fit. Approvals are not here: see `agreed`.
const either = (rows) => "(?:" + rows.join("|") + ")";

const usual = "my usual";
const regulars = "my regular orders";
// Single words, in any order. A "no", a "not" or an "if" is not one of them.
const lead = either([
  "please|kindly|genie|hey|hi|hello|ok|okay|alright|so|and|also|now|then|yes|yeah|yep",
  "sure|well|um+|uh+|hm+|oh|just|actually|sorry|listen|thanks|again|really|rather",
  "i|i(?:'|’)?(?:m|d|ll|ve)|we|you|me|us|am|would|will|can|could|may|to|go|going|ahead",
  "like|love|prefer|want|wanna|wish|need|let|let(?:'|’)?s|help|try|trying|looking|ready",
  "think|guess|feel",
]);
const tail = either([
  "please|now|right now|genie|again|once more|for me|for us|thanks|thank you|asap",
  "today|tonight|then|first|quickly|if (?:you can|possible)|(?:this|once) (?:time|again)",
  "for (?:breakfast|lunch|dinner)|sir|ma(?:'|’)?am|bro|bhai|yaar|ji",
]);

const get = either([
  "(?:order|get|send|make|bring|give|show|tell|remind)(?: me)?|eat|have|having|repeat",
  "reorder|re-order|go (?:with|for)|take|try|do|see|know|pick|choose|buy|list|check",
  "place(?: an order for)?|start with|stick (?:with|to)|what(?:'|’)?s|what (?:is|are|was|were)",
  "do you (?:know|remember|have)|eating|ordering",
]);
const habit =
  "(?:usual|usually|regular|favou?rite|frequent|repeat(?:ed)?|normal)s?";
const food = "(?:orders?|meals?|foods?|ones?|things?|items?|dish(?:es)?|stuff)";
const often = "(?:usually|always|normally|often|regularly|mostly|typically)";
const eat = "(?:order|eat|have|get|take|go for)";
const venue = "(?<venue> (?:from|at) (?!home\\b).+?)?";
const order =
  "(?:my|the|this|that) (?:last |latest |current |recent |food )*orders?";
const basket = "(?:my|the) (?:cart|basket)";

// With two orders on the way, "my last order" already says which one.
const latest = (s) =>
  (/\b(?:last|latest|recent)\b/.test(s) ? "last " : "") + "order";

const commands = [
  // Several regulars come back as a list. A usual is the one repeated most.
  [
    `(?:${get} )?(?:(?:my|our) (?:most )?${habit}(?: ${habit})*(?: ${food})?|the usual(?: ${food})?)`,
    (s) => (/\busual/.test(s) && !/\borders\b/.test(s) ? usual : regulars),
  ],
  [
    `(?:${get} )?(?:what(?:ever)?|(?:the )?(?:one|same|thing|dish|food|same thing)|something)(?: that)? (?:i|we) ${often} ${eat}`,
    () => usual,
  ],
  [
    `(?:${get} )?(?:the )?(?:same )?(?:as|like) (?:usual|always)|(?:the )?same as always`,
    () => usual,
  ],
  [
    `(?:(?:do i|have i got|did i) (?:have |get )?|is there |are there |(?:check|see|know|tell me) (?:if|whether) (?:i have|there(?:'|’)?s|there (?:is|are)) )(?:a |an |any |my )?${habit}(?: ${food})?(?: (?:on|in|for|with) (?:my|this) (?:account|history|profile)| yet| so far| saved)*`,
    () => regulars,
  ],
  [`what do (?:i|we) ${often} ${eat}`, () => "what do i usually order"],
  [
    `(?:repeat|reorder|re-order|order|get|have|send)(?: me)? (?:(?:my|the) (?:last|previous|earlier) (?:order|meal|one)|(?:the )?same(?: (?:thing|order|food|one))?(?: as (?:last time|before|yesterday))?)`,
    () => "reorder",
  ],
  // Only a tracking word reads an order. "My order" alone may mean the cart.
  [
    `(?:track|follow|check(?: on)?|(?:(?:see|know|get|check|tell me|show(?: me)?|give me|what(?:'|’)?s|what is) )?(?:the )?(?:status|progress) of) ${order}(?: status)?`,
    (s) => "track my " + latest(s),
  ],
  [
    `(?:know |see |tell me |find out |check )?(?:where(?:'|’)?s ${order}|where (?:is )?${order}(?: is)?(?: at)?)`,
    (s) => "track my " + latest(s),
  ],
  [`cancel ${order}`, (s) => "cancel my " + latest(s)],
  [`(?:track|cancel) (?:my|the) order (?:from|at) .+`, (s) => s],
  [
    `(?:see|show(?: me)?|view|check|review|open|look at|go (?:to|over)|display) ${basket}`,
    () => "review my cart",
  ],
  [
    `(?:see |show me |tell me |check |know )?what(?:'|’)?s (?:in|inside) ${basket}`,
    () => "what's in my cart",
  ],
  [
    `(?:clear|empty|reset) ${basket}|(?:remove|delete|clear) everything(?: (?:from|in) ${basket})?`,
    () => "clear my cart",
  ],
  ["start (?:over|again|afresh|fresh)", () => "start over"],
  [`(?:check ?out|proceed to checkout)`, () => "checkout"],
  [
    `(?:see|show(?: me)?|have|get|give me|view) (?:some |any |a few )?(?:more|other|different) (?:options|dishes|choices|ones)`,
    () => "show more options",
  ],
].map(([pattern, value]) => [
  new RegExp(`^(?:${lead} )*(?<said>${pattern})${venue}(?: ${tail})*$`),
  value,
]);

export function command(text) {
  const s = text
    .replace(/[,.!?;:\u2026\u2013\u2014]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (s.length > 120) return;
  for (const [pattern, value] of commands) {
    const m = pattern.exec(s);
    if (!m) continue;
    const plain = value(m.groups.said);
    // "Can I cancel my order" asks whether it is possible.
    if (
      /^(?:cancel|clear|start)/.test(plain) &&
      /\b(?:(?:can|could|may) (?:i|we)|will)\b/.test(s)
    )
      return;
    // Only a repeat can name its restaurant this way.
    if (!m.groups.venue) return plain;
    if ([usual, regulars].includes(plain)) return plain + m.groups.venue;
  }
}

// The same polite words around a group command. The caller checks that what is
// left is one it knows.
const wrapped = new RegExp(`^(?:${lead} )*(?<said>.+?)(?: ${tail})*$`);
export const unwrapped = (text) =>
  wrapped
    .exec(
      text
        .replace(/[,.!?]+/g, " ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    ?.groups.said.replace(/^(?:see|show me) /, "show ");
