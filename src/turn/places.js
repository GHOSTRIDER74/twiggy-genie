import { pairTurn } from "../dialogue.js";
import { diagnose } from "../availability.js";
import { parse } from "../intent.js";
import { listVenues, venueNamed } from "../venues.js";
import { unlistedDish } from "../phrases.js";
import { answer, ask } from "./replies.js";

// Open the menu of a restaurant from the last list.
export function openVenue(t) {
  const { raw, venues } = t;
  const venue = venues && venueNamed(raw, venues);
  if (venue) return t.again("show menu from " + venue.toLowerCase());
}

// Put two or three named dishes side by side.
export async function compare(t) {
  const { state, call, cart, s, filters } = t;
  delete state.miss;
  if (
    /\b(?:difference between|compare|vs\.?|versus|which (?:is|one is) \w+er)\b/.test(
      s,
    )
  ) {
    const wanted = [
      ...new Set(
        s
          .split(/\s+(?:and|or|vs\.?|versus|with|to)\s+|,\s*/)
          .map((part) => parse(part).query)
          .filter(Boolean),
      ),
    ];
    const unknown = unlistedDish(s);
    if (unknown)
      return ask(
        "No menu here lists " +
          unknown +
          ", so I can’t compare it. Which other dish should I check?",
      );
    if (wanted.length === 2 || wanted.length === 3) {
      const reply = await compareDishes(wanted, { filters, cart, call, state });
      if (reply) return reply;
    }
  }
}

// List restaurants when the diner asks for a place.
export async function findPlaces(t) {
  const {
    state,
    call,
    profile,
    cart,
    s,
    filters,
    literalQuery,
    cuisine,
    rating,
    cap,
  } = t;
  if (
    /\b(?:restaurants|places|venues|kitchens|eateries)\b|\b(?:which|best|top(?:[- ]rated)?|nearest|closest|cheapest|fastest|quickest|highest[- ]rated|good) (?:restaurant|place)\b|\b(?:recommend|suggest|is there) (?:me )?(?:a|an|any|some) (?:\w+ )?(?:restaurant|place)\b|^where (?:can|do|should|could) i (?:get|find|eat|have|order)\b/.test(
      s,
    ) &&
    (!/\b(?:order|add|swap|replace|remove|same|both|friends?)\b/.test(s) ||
      /\b(?:which|what) (?:is|are) the (?:best|top|nearest|closest|cheapest|good)\b|^where /.test(
        s,
      ))
  ) {
    const found = await call("search_restaurants", {
      ...filters,
      query: literalQuery,
      cuisine,
      min_rating: rating,
    });
    const list = listVenues(found.restaurants, {
      s,
      city: profile.city,
      subject: literalQuery ?? cuisine,
    });
    if (list) {
      state.venues = list.names;
      return answer("details", list.text, { prompts: list.prompts });
    }
    // Say why nothing matches, then still answer the question about places.
    if (literalQuery || cuisine) {
      const reason = diagnose({
        profile,
        query: literalQuery,
        cuisine,
        rating,
        filters,
        count: 1,
        available: cap - cart.total,
        cap,
      });
      const { restaurants } = await call("search_restaurants", {
        ...filters,
        min_rating: rating,
      });
      const others = listVenues(restaurants, { s, city: profile.city });
      if (others) {
        state.venues = others.names;
        return answer("details", reason + "\n" + others.text, {
          prompts: others.prompts,
        });
      }
    }
  }
}

// Find a dish each for two diners.
export async function pairUp(t) {
  const { state, call, cart, s, cap, context } = t;
  const pairReply = await pairTurn(s, state, cart, cap, call, context);
  if (pairReply) return pairReply;
}

// Put one listing of each dish side by side, using menu facts only.
async function compareDishes(wanted, { filters, cart, call, state }) {
  const items = [];
  for (const query of wanted) {
    const { restaurants } = await call("search_restaurants", {
      ...filters,
      query,
      include_dishes: true,
    });
    const [best] = restaurants
      .flatMap((r) =>
        r.matching_dishes
          .filter((d) => d.name.toLowerCase().includes(query))
          .map((d) => ({ ...d, venue: r.name, cuisine: r.cuisine })),
      )
      .sort((a, b) => b.rating - a.rating || a.price - b.price);
    if (best && !items.some((d) => d.id === best.id)) items.push(best);
  }
  if (items.length < 2) return;
  state.choices = { revision: cart.revision, items, quantity: 1 };
  return answer(
    "options",
    "Here is the best rated listing of each that fits your preferences.\n" +
      items
        .map(
          (d, i) =>
            i +
            1 +
            ". " +
            [
              d.name,
              d.venue,
              "₹" + d.price,
              d.eta_minutes + " min",
              "spice " + d.spice_level + "/5",
              "★ " + d.rating,
            ].join(" · "),
        )
        .join("\n") +
      "\nWhich option would you like?",
    {
      cardLead:
        "Here is the best rated listing of each that fits your preferences.",
      grounded: true,
      options: items.map((d) => d.name),
    },
  );
}
