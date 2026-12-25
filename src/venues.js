// Lists restaurants, so "top rated places near me" gets places and not dishes.
const places = ["first", "second", "third", "fourth", "fifth"];

export function listVenues(rows, { s, city, subject }) {
  if (!rows.length) return;
  const by = /cheap|affordable|lowest price/.test(s)
    ? ["with the lowest prices first", (r) => r.min_price]
    : /nearest|closest/.test(s)
      ? ["nearest first", (r) => r.distance_km]
      : /fast|quick/.test(s)
        ? ["fastest first", (r) => r.eta_minutes]
        : ["best rated first", (r) => -r.rating];
  const top = rows.toSorted((a, b) => by[1](a) - by[1](b)).slice(0, 5);
  const names = top.map((r) => r.name);
  const count =
    rows.length === 1 ? "1 open restaurant" : rows.length + " open restaurants";
  return {
    names,
    text:
      count +
      " in " +
      city +
      (rows.length === 1 ? " fits" : " fit") +
      (subject ? " your search for " + subject : " your preferences") +
      (rows.length > 1 ? ", " + by[0] : "") +
      ".\n" +
      top
        .map(
          (r, i) =>
            i +
            1 +
            ". " +
            [
              r.name,
              r.cuisine,
              "★ " + r.rating,
              /price/.test(by[0])
                ? "from ₹" + r.min_price
                : r.eta_minutes + " min",
            ].join(", "),
        )
        .join("\n") +
      "\nSay a number to see that menu.",
    prompts: names.slice(0, 3).map((name) => "Show menu from " + name),
  };
}

// "The second one", "3" or "its name" after a list of restaurants.
export function venueNamed(raw, names) {
  const named = names.find((n) => raw.includes(n.toLowerCase()));
  if (named && /^(?:show|open|see|view|the |menu)|menu$/.test(raw))
    return named;
  const m = raw.match(
    /^(?:(?:show|open|see|view|pick|choose|what does) )?(?:me )?(?:the )?(?:menu (?:of|from|for|at) )?(?:the )?(?:number |option )?(first|second|third|fourth|fifth|[1-5])(?: one| restaurant| place)?(?:(?:'|’)s)?(?: menu)?(?: please)?$/,
  );
  if (!m) return;
  const at = places.indexOf(m[1]);
  return names[at < 0 ? Number(m[1]) - 1 : at];
}
