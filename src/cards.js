import { byDish, byRestaurant } from "./catalog.js";
import { id } from "./store.js";

// A card is a view of a numbered option. Never extract a price or dish from prose.
export function recommendationCards(result, state) {
  if (!result.options?.length) return;
  const choices = state.shared ? state.shared.options : state.choices;
  if (!choices || choices.items.length !== result.options.length) return;
  const quantity = state.shared ? choices.count : choices.quantity;
  if (!Number.isInteger(quantity) || quantity < 1) return;
  const items = choices.items.map((item) => {
    const dish = byDish.get(item.id),
      venue = byRestaurant.get(dish?.restaurant_id);
    if (!dish || !venue || !Number.isInteger(item.eta_minutes)) return;
    return {
      id: dish.id,
      name: dish.name,
      restaurant: venue.name,
      cuisine: venue.cuisine,
      price: dish.price,
      rating: dish.rating,
      eta_minutes: item.eta_minutes,
      spice_level: dish.spice_level,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      allergens: dish.allergens,
      ...(item.why ? { why: item.why } : {}),
    };
  });
  if (items.some((item) => !item)) return;
  choices.setId = id();
  return {
    setId: choices.setId,
    items,
    quantity,
    lead: result.cardLead,
    swap: !!choices.replace,
  };
}

// Reject clicks from a different option list even when the cart revision is unchanged.
export function currentPick(state, request) {
  if (!request.pick) return true;
  const choices = state.shared ? state.shared.options : state.choices;
  const { setId, number } = request.pick;
  return (
    !request.explore &&
    !request.personal &&
    choices?.setId === setId &&
    number <= choices.items.length &&
    request.text === "Option " + number
  );
}
