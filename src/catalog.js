import { readFileSync } from "node:fs";
import { similarity } from "./goals.js";
import { z } from "zod";
const load = (name) =>
  JSON.parse(
    readFileSync(
      new URL("../twiggy_genie_v1/" + name + ".json", import.meta.url),
    ),
  );
// Only structured catalogue fields enter the commerce and agent boundaries.
export const restaurants = load("restaurants").map(
  ({
    id,
    name,
    city,
    cuisine,
    lat,
    lng,
    rating,
    open_hours,
    is_open,
    price_band,
  }) => ({
    id,
    name,
    city,
    cuisine,
    lat,
    lng,
    rating,
    open_hours,
    is_open,
    price_band,
  }),
);
export const cities = [...new Set(restaurants.map((r) => r.city))];
export const dishes = load("dishes");
export const byDish = new Map(dishes.map((d) => [d.id, d]));
export const byRestaurant = new Map(restaurants.map((r) => [r.id, r]));
export const menus = new Map(
  restaurants.map((r) => [
    r.id,
    dishes.filter((d) => d.restaurant_id === r.id),
  ]),
);
export const centers = Object.fromEntries(
  cities.map((city) => {
    const rs = restaurants.filter((r) => r.city === city);
    const mean = (k) => rs.reduce((sum, r) => sum + r[k], 0) / rs.length;
    return [city, { lat: mean("lat"), lng: mean("lng") }];
  }),
);
export class Problem extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
export function ensure(ok, code, message, status) {
  if (!ok) throw new Problem(code, message, status);
}
export const allergens = [
  "peanut",
  "tree_nut",
  "dairy",
  "egg",
  "soy",
  "gluten",
  "shellfish",
];
const aliases = {
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nuts: "tree_nut",
  milk: "dairy",
  eggs: "egg",
  soya: "soy",
  wheat: "gluten",
  prawn: "shellfish",
  shrimp: "shellfish",
  prawns: "shellfish",
  cashew: "tree_nut",
  almond: "tree_nut",
};
export const allergyList = z
  .array(
    z
      .string()
      .max(40)
      .transform((s) => s.trim().toLowerCase().replace(/[ -]/g, "_"))
      .transform((s) => aliases[s] || s)
      .pipe(z.enum([...allergens, "nuts", "nut"])),
  )
  .max(20)
  .transform((items) => [
    ...new Set(
      items.flatMap((a) =>
        a === "nuts" || a === "nut" ? ["tree_nut", "peanut"] : [a],
      ),
    ),
  ]);
export const diet = z.enum(["veg", "jain", "eggetarian", "nonveg"]);
export const spice = z.number().int().min(0).max(5);
// Testers and forms write "bangalore", "Vegetarian" or "non-veg".
const renamed = {
  bangalore: "Bengaluru",
  bombay: "Mumbai",
  madras: "Chennai",
  "new delhi": "Delhi",
  vegetarian: "veg",
  "non-veg": "nonveg",
  "non veg": "nonveg",
  "non-vegetarian": "nonveg",
  eggitarian: "eggetarian",
};
const spelled = (values) => (raw) => {
  if (typeof raw !== "string") return raw;
  const s = raw.trim().toLowerCase();
  return renamed[s] ?? values.find((v) => v.toLowerCase() === s) ?? raw;
};
export const profile = z
  .strictObject({
    name: z.string().trim().min(1).max(60).optional(),
    city: z.preprocess(spelled(cities), z.enum(cities)),
    diet: z.preprocess(spelled(diet.options), diet),
    max_spice: spice.optional(),
    allergens: allergyList.default([]),
    // null means the diner chose no limit. Inside the server that is Infinity,
    // which JSON writes back as null.
    budget: z
      .number()
      .int()
      .min(1)
      .max(100000)
      .nullable()
      .default(500)
      .transform((n) => n ?? Infinity),
    address: z.string().trim().min(1).max(240).default("City centre"),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine(
    (p) => (p.lat == null) === (p.lng == null),
    "Supply both coordinates",
  );
export const within = (cap) => (cap === Infinity ? "" : " within ₹" + cap);
export function conflict(d, p) {
  const allergens = d.allergens.filter((a) => p.allergens.includes(a));
  if (allergens.length)
    return "Listed allergen · " + allergens.join(", ").replaceAll("_", " ");
  if (p.diet === "jain" && (!d.jain_friendly || d.veg_type !== "veg"))
    return "Outside your Jain diet";
  if (p.diet === "veg" && d.veg_type !== "veg")
    return "Outside your vegetarian diet";
  if (p.diet === "eggetarian" && d.veg_type === "nonveg")
    return "Outside your eggetarian diet";
  if (d.spice_level > (p.max_spice ?? 5))
    return "Above your spice limit of " + p.max_spice + "/5";
}
export function compatible(d, p) {
  return !conflict(d, p);
}
function travel(r, p) {
  const a = p.lat == null ? centers[p.city] : p;
  const rad = Math.PI / 180;
  const h =
    Math.sin(((r.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) *
      Math.cos(r.lat * rad) *
      Math.sin(((r.lng - a.lng) * rad) / 2) ** 2;
  const km = 12742 * Math.asin(Math.sqrt(Math.min(1, h)));
  return {
    distance_km: Math.round(km * 100) / 100,
    travel_minutes: Math.ceil((km * 60) / 25),
  };
}
// Menus in other cities can be read but not ordered from. Coordinates in the
// profile belong to its own city, so a remote estimate starts at that city's centre.
export function viewer(r, p) {
  return r.city === p.city
    ? p
    : { ...p, city: r.city, lat: undefined, lng: undefined };
}
export function details(r, p) {
  return { ...r, ...travel(r, p) };
}
export function matches(r, p, f = {}) {
  const { travel_minutes } = travel(r, p);
  const q = f.query?.toLowerCase() || "";
  return menus
    .get(r.id)
    .filter(
      (d) =>
        compatible(d, p) &&
        compatible(d, {
          diet: f.diet ?? (f.veg ? "veg" : "nonveg"),
          allergens: f.exclude_allergens ?? [],
        }) &&
        (!f.veg || d.veg_type === "veg") &&
        d.price <= Math.min(p.budget, f.max_price ?? Infinity) &&
        d.price >= (f.min_price ?? 0) &&
        d.spice_level >= (f.min_spice ?? 0) &&
        d.spice_level <= (f.max_spice ?? 5) &&
        d.prep_minutes + travel_minutes <= (f.max_eta ?? Infinity) &&
        [d.name, r.name, r.cuisine].some((x) => x.toLowerCase().includes(q)),
    )
    .map((d) => ({ ...d, eta_minutes: d.prep_minutes + travel_minutes }))
    .sort((a, b) => b.rating - a.rating || a.price - b.price);
}
export function search(p, f) {
  return restaurants
    .filter(
      (r) =>
        r.city === p.city &&
        (!f.city || r.city === f.city) &&
        (r.is_open || f.open_only === false) &&
        (!f.cuisine ||
          r.cuisine.toLowerCase().includes(f.cuisine.toLowerCase())) &&
        r.rating >= (f.min_rating ?? 0),
    )
    .flatMap((r) => {
      const items = matches(r, p, f);
      if (!items.length) return [];
      // Rank only rows that have passed every hard filter. Keep the default
      // rating and price order on ties. A ranking hint never widens the search.
      if (f.similar_to || f.cheapest_first)
        items.sort(
          (a, b) =>
            (f.cheapest_first ? a.price - b.price : 0) ||
            similarity(b, f.similar_to) - similarity(a, f.similar_to),
        );
      return [
        {
          ...details(r, p),
          min_price: Math.min(...items.map((d) => d.price)),
          eta_minutes: Math.min(...items.map((d) => d.eta_minutes)),
          best_match: items[0],
          ...(f.include_dishes ? { matching_dishes: items } : {}),
        },
      ];
    })
    .sort((a, b) => b.rating - a.rating || a.eta_minutes - b.eta_minutes);
}
