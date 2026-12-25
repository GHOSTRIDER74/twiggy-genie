import { z } from "zod";
import { byRestaurant, restaurants } from "./catalog.js";
import { conditions } from "./weather.js";
import { cuisines, families, heat, priorities } from "./food-intent.js";

const vocabulary = {
  dish: families,
  cuisine: cuisines,
  spice: heat,
  priority: priorities,
};
const saved = z.strictObject({
  ...Object.fromEntries(
    Object.entries(vocabulary).map(([k, values]) => [
      k,
      z.enum(values).optional(),
    ]),
  ),
  restaurants: z
    .array(z.string().refine((id) => byRestaurant.has(id)))
    .max(10)
    .optional(),
});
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
  const { restaurants: ids = [], ...prefs } = saved.parse(db.preferences(uid));
  let liked = ids;
  const city = db.user(uid).profile.city;
  const names = () =>
    liked.map((id) => byRestaurant.get(id).name).join(" and ");
  let cached;
  const recurring = () => (cached ??= frequent(db.recentOrders(uid)) ?? "");
  function update(values, forget = false) {
    db.setPreferences(
      uid,
      saved.parse({
        ...values,
        ...(liked.length && !forget && { restaurants: liked }),
      }),
      forget,
    );
  }
  function favourite(id, on) {
    liked = liked.filter((x) => x !== id);
    if (on) liked = [...liked, id].slice(-10);
    update(prefs);
  }
  // Chat names a restaurant with or without its number.
  function restaurantTurn(raw, reply) {
    const m =
      raw.match(
        /^(?:please )?(?:remember(?: that)?[,:]? )?my favou?rite (?:restaurant|place) is (.+)$/,
      ) ??
      raw.match(
        /^(?:please )?(?:remember(?: that)?[,:]? )?(?:i (?:really )?(?:like|love|prefer) (?:ordering |eating )?(?:from |at )?|add |save )(.+?)(?: (?:to|as) (?:a |my )?favou?rites?)?$/,
      );
    const drop = raw.match(
      /^(?:please )?(?:remove|forget) (.+?)(?: from my favou?rites?)?$/,
    );
    const name = (m ?? drop)?.[1];
    if (!name) return;
    const found = restaurants.filter(
      (r) =>
        r.name.toLowerCase() === name ||
        r.name.toLowerCase().replace(/ \d+$/, "") === name,
    );
    const local = found.filter((r) => r.city === city);
    if (!found.length)
      return /favou?rite (?:restaurant|place) is/.test(raw)
        ? reply(
            "I can’t find a restaurant called that. Open its menu in Explore and tap the heart to save it.",
          )
        : undefined;
    const picks = local.length ? local : found;
    if (picks.length > 1)
      return reply(
        "I know " + picks.map((r) => r.name).join(" and ") + ". Which one?",
        {
          prompts: picks.map((r) => "My favourite restaurant is " + r.name),
        },
      );
    favourite(picks[0].id, !drop);
    return reply(
      drop
        ? picks[0].name + " is no longer a favourite."
        : picks[0].name +
            " is now a favourite. I’ll put it first when it fits your limits.",
    );
  }
  function command(raw) {
    const reply = (text, extra) => ({ kind: "memory", text, ...extra });
    if (
      /^(?:forget|clear|reset|delete) (?:all )?(?:my )?(?:preferences|memory|food preferences|favorites|favourites)$/.test(
        raw,
      )
    ) {
      liked = [];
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
          (liked.length
            ? " Your favourite restaurants are " + names() + "."
            : "") +
          " Say “remember I prefer mild South Indian food” or “forget my preferences”.",
        repeated ? { prompts: ["My regular orders"] } : {},
      );
    }
    if (
      /^(?:show |what are )?my favou?rites?(?: restaurants?)?$/.test(raw) &&
      liked.length
    )
      return reply("Your favourite restaurants are " + names() + ".");
    const venue = restaurantTurn(raw, reply);
    if (venue) return venue;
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
    favourite,
    favourites: () => liked,
    // Everything ranking may use. Orders older than a "forget" are left out.
    signals() {
      const dishes = new Map();
      const venues = new Map();
      for (const order of db.recentOrders(uid)) {
        if (order.status === "CANCELLED") continue;
        for (const name of new Set(
          order.items.map((d) => d.name.split(" (")[0]),
        ))
          dishes.set(name, (dishes.get(name) ?? 0) + 1);
        const id = order.restaurant.id;
        venues.set(id, (venues.get(id) ?? 0) + 1);
      }
      return {
        prefs: this.preferences(),
        favourites: new Set(liked),
        past: { dishes, venues },
      };
    },
    preferences: () => ({ ...prefs, dish: prefs.dish || recurring() }),
  };
}

// Rank only items that passed the live MCP filters.
export function rankSuggestions(rows, prefs, priority, meal, signals = {}) {
  const { favourites, past, weather } = signals;
  const mood = conditions[weather?.kind];
  const learned = (d) =>
    Number(!!favourites?.has(d.restaurant_id)) * 6 +
    Math.min(3, past?.dishes.get(d.name.split(" (")[0]) ?? 0) +
    Math.min(2, past?.venues.get(d.restaurant_id) ?? 0);
  const fits = (d) =>
    Number(!!meal?.dishes.test(d.name)) + Number(!!mood?.dishes.test(d.name));
  const score = (d) =>
    learned(d) +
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
      fits(b) - fits(a) ||
      b.rating - a.rating ||
      a.eta_minutes - b.eta_minutes ||
      a.price - b.price,
  );
}
