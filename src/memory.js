import { z } from "zod";
import { cuisines, families, heat, priorities } from "./food-intent.js";

const vocabulary = {
  dish: families,
  cuisine: cuisines,
  spice: heat,
  priority: priorities,
};
const saved = z.strictObject(
  Object.fromEntries(
    Object.entries(vocabulary).map(([k, values]) => [
      k,
      z.enum(values).optional(),
    ]),
  ),
);
const canonical = new Map(
  Object.entries(vocabulary).flatMap(([k, values]) =>
    values.map((v) => [v.toLowerCase(), [k, v]]),
  ),
);
const aliases = new Map([
  ["quick delivery", "fastest"],
  ["fast delivery", "fastest"],
  ["low prices", "cheapest"],
  ["budget friendly", "cheapest"],
  ["teekha", "spicy"],
  ["halka", "mild"],
]);

// One vote per order per dish family. Ties keep the most recent family.
function frequent(orders) {
  const counts = new Map();
  for (const order of orders) {
    if (order.status === "CANCELLED") continue;
    for (const name of new Set(order.items.map((d) => d.name.split(" (")[0])))
      counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])[0]?.[0];
}

export function memoryFor(db, uid) {
  const prefs = saved.parse(db.preferences(uid));
  let cached;
  const recurring = () => (cached ??= frequent(db.recentOrders(uid)) ?? "");
  function update(values, forget = false) {
    db.setPreferences(uid, saved.parse(values), forget);
  }
  function command(raw) {
    const reply = (text) => ({ kind: "memory", text });
    if (
      /^(?:forget|clear|reset|delete) (?:all )?(?:my )?(?:preferences|memory|food preferences|favorites|favourites)$/.test(
        raw,
      )
    ) {
      update({}, true);
      return reply(
        "I cleared your saved tastes and stopped using earlier orders for suggestions. Your safety profile, order records and cart are unchanged.",
      );
    }
    if (
      /^(?:what do you remember(?: about me)?|(?:show |view )?my (?:food )?preferences|what do i (?:usually order|like))$/.test(
        raw,
      )
    ) {
      const values = Object.values(prefs);
      const repeated = recurring();
      return reply(
        (values.length
          ? "You prefer " + values.join(", ") + "."
          : "You have no saved tastes.") +
          (repeated ? " You often order " + repeated + "." : "") +
          " Say “remember I prefer mild South Indian food” or “forget my preferences”.",
      );
    }
    if (
      !/^(?:please )?(?:remember|save |forget |clear my preference|my favou?rite |i prefer |i usually prefer )/.test(
        raw,
      )
    )
      return;
    const request = raw
      .replace(/^(?:please )?(?:remember(?: that)?[,:]? |save (?:that )?)?/, "")
      .replace(
        /^(?:(?:i (?:usually )?(?:prefer|like|love)) |my favou?rite (?:food|dish|cuisine) is )/,
        "",
      )
      .replace(/ (?:food|cuisine|dishes|meals|from now on)$/, "");
    const values = {};
    const parts = request.split(/, | and | aur /);
    for (let part of parts) {
      const prefix = part.match(
        /^(no heat|mild|medium|spicy|teekha|halka) (.+)$/,
      );
      if (prefix) {
        values.spice = aliases.get(prefix[1]) ?? prefix[1];
        part = prefix[2];
      }
      const field = canonical.get(aliases.get(part) ?? part);
      if (!field)
        return reply(
          "I can save a menu dish, cuisine, spice level or ranking preference. Edit your profile for diet, allergens, address and budget. Nothing changed.",
        );
      values[field[0]] = field[1];
    }
    update({ ...prefs, ...values });
    return reply(
      "I’ll remember " +
        Object.values(values).join(", ") +
        " for future suggestions. You can ask me to forget your preferences.",
    );
  }
  return {
    command,
    preferences: () => ({ ...prefs, dish: prefs.dish || recurring() }),
  };
}

// Rank only items that passed the live MCP filters.
export function rankSuggestions(rows, prefs, priority, meal) {
  const score = (d) =>
    Number(d.name.split(" (")[0] === prefs.dish) * 8 +
    Number(d.cuisine === prefs.cuisine) * 4 +
    Number(
      (prefs.spice === "no heat" && d.spice_level === 0
        ? "no heat"
        : d.spice_level <= 2
          ? "mild"
          : d.spice_level === 3
            ? "medium"
            : "spicy") === prefs.spice,
    ) *
      2;
  function by(d, key) {
    if (key === "fastest") return d.eta_minutes;
    if (key === "cheapest") return d.price;
    if (key === "highest rated") return -d.rating;
    return 0;
  }
  return rows.sort(
    (a, b) =>
      by(a, priority) - by(b, priority) ||
      score(b) - score(a) ||
      by(a, prefs.priority) - by(b, prefs.priority) ||
      (meal
        ? Number(meal.dishes.test(b.name)) - Number(meal.dishes.test(a.name))
        : 0) ||
      b.rating - a.rating ||
      a.eta_minutes - b.eta_minutes ||
      a.price - b.price,
  );
}
