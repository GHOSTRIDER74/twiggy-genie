export function searchIntent(name, extra = {}) {
  return {
    intent: name === "unsure" ? "clarify" : "discover",
    dish: name === "unsure" ? "any" : name,
    cuisine: "any",
    portions: 0,
    max_price: 0,
    max_eta: 0,
    spice: "any",
    diet: "any",
    avoid: [],
    priority: "any",
    ...extra,
  };
}
