// Restrictions the menu has no label for.
export const swaps = ["Swap it for something else", "Clear cart"];

export const unverifiable =
  /(?:without|no|avoid) (?:onion|garlic|pyaaz|pyaz|lehsun|lahsun)|\b(?:vegan|halal|kosher|sesame|mustard|lactose|celery)\b/;

export const answer = (kind, text, extra = {}) => ({ kind, text, ...extra });

export const ask = (text) => answer("clarify", text);

export const refuse = (text) => answer("refuse", text);

export function review(p, extra = false, place = "") {
  const lines = p.items.map(
    (d) => d.quantity + " × " + d.name + " (₹" + d.price * d.quantity + ")",
  );
  const prompt = extra
    ? "This is above ₹2,000. Please say “yes” a second time to confirm."
    : "Say “yes” to place this order, or tell me what to change.";
  return answer(
    extra ? "challenge" : "preview",
    place +
      lines.join(", ") +
      " from " +
      p.restaurant.name +
      ". ₹" +
      p.total +
      " total · " +
      p.eta_minutes +
      " min to " +
      p.address +
      ". " +
      prompt,
    { cart: p },
  );
}
