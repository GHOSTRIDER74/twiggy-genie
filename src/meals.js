// All six delivery cities use IST, independent of the host's time zone.
// These are ranking hints based on dish names, never claims about availability.
const hourInIndia = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  hour: "2-digit",
  hourCycle: "h23",
});
const meals = [
  {
    name: "Breakfast",
    from: 5,
    to: 11,
    request: /\b(?:breakfast|morning|nashta)\b/,
    dishes: /dosa|idli|upma|medu vada|paratha|sprouts/i,
  },
  {
    name: "Lunch",
    from: 11,
    to: 16,
    request: /\b(?:lunch|afternoon)\b/,
    dishes: /thali|biryani|bowl|rice|salad|khichdi|chole/i,
  },
  {
    name: "Snack",
    from: 16,
    to: 19,
    request: /\b(?:snacks?|tea ?time|evening)\b/,
    dishes: /chaat|puri|pav|dabeli|roll|chikki|medu vada|chilli paneer/i,
  },
  {
    name: "Dinner",
    from: 19,
    to: 23,
    request: /\b(?:dinner|supper|tonight)\b/,
    dishes: /dal makhani|butter|kadai|thali|curry|biryani|rogan josh|khichdi/i,
  },
  {
    name: "Late-night",
    request: /\b(?:late[ -]night|midnight)\b/,
    dishes: /roll|noodles|khichdi|dosa|bowl|fried rice|brownie/i,
  },
];
export function mealAt(now) {
  const hour = Number(hourInIndia.format(now));
  return meals.find((m) => hour >= m.from && hour < m.to) ?? meals.at(-1);
}
export function mealRequest(text, now) {
  const named = meals.at(-1).request.test(text)
    ? meals.at(-1)
    : meals.find((m) => m.request.test(text));
  if (named) return { meal: named, automatic: false };
  if (
    /\b(?:right now|at this time|for now|this time of day|surprise me|what should i (?:eat|have)|recommend something|suggest something|what.s good now)\b/.test(
      text,
    )
  )
    return { meal: mealAt(now), automatic: true };
}
