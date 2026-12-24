import { art, heatLabels } from "./explore.js";
// Rows follow the generated sheet. Two unused tiles have no menu mapping.
const tiles = [
  [
    "Medu Vada",
    "Idli Sambar",
    "Masala Dosa",
    "Rava Upma",
    "Lemon Rice",
    "Mysore Masala Dosa",
  ],
  [
    "Veg Manchurian",
    "Kung Pao Chicken",
    "Chilli Paneer",
    "Schezwan Fried Rice",
    "Egg Fried Rice",
    "Veg Hakka Noodles",
  ],
  [
    "Paneer Biryani",
    "Egg Biryani",
    "Veg Dum Biryani",
    "Mutton Biryani",
    "Hyderabadi Chicken Biryani",
    "Chettinad Chicken",
  ],
  [
    "Pav Bhaji",
    "Vada Pav",
    "Pani Puri",
    "Dabeli",
    "Bhel Puri",
    "Chicken Kathi Roll",
  ],
  [
    "Sprouts Chaat",
    "Paneer Tikka Salad",
    "Millet Khichdi",
    "Grilled Chicken Bowl",
    "Quinoa Salad",
    "Veg Thali",
  ],
  [
    "Rasmalai",
    "Fruit Custard",
    "Peanut Chikki",
    "Gulab Jamun",
    "Chocolate Brownie",
    null,
  ],
  [
    "Jeera Rice",
    "Chole Bhature",
    "Dal Makhani",
    "Aloo Paratha",
    "Rogan Josh",
    "Butter Chicken",
  ],
  [
    "Paneer Butter Masala",
    "Kadai Paneer",
    "Fish Fry",
    "Crab Masala",
    "Prawn Curry",
    null,
  ],
].flat();
export function dishTile(name) {
  return tiles.indexOf(name.split(" (")[0]);
}
function illustration(d) {
  const tile = dishTile(d.name);
  if (tile < 0) return art(d);
  return (
    '<span class="plate col-' +
    (tile % 6) +
    " row-" +
    Math.floor(tile / 6) +
    '" aria-hidden="true"></span>'
  );
}
const stages = [
  ["PLACED", "Placed", "receipt-text"],
  ["ACCEPTED", "Accepted", "check-check"],
  ["PREPARING", "Cooking", "chef-hat"],
  ["OUT_FOR_DELIVERY", "On the way", "bike"],
  ["DELIVERED", "Delivered", "package-check"],
];
const icon = (name) => '<i data-icon="' + name + '" aria-hidden="true"></i>';
export function timeline(status) {
  if (status === "CANCELLED")
    return (
      '<div class="cancel-stop">' + icon("circle-x") + "Delivery stopped</div>"
    );
  const step = stages.findIndex(([key]) => key === status);
  if (step < 0) return "";
  return (
    '<ol class="journey" aria-label="Delivery progress">' +
    stages
      .map(
        ([, label, symbol], i) =>
          "<li " +
          (step === i ? 'aria-current="step"' : "") +
          ' class="' +
          (i < step ? "done" : i === step ? "current" : "upcoming") +
          '"><span>' +
          icon(symbol) +
          "</span>" +
          label +
          "</li>",
      )
      .join("") +
    "</ol>"
  );
}

export function renderCards(root, cards, { money, h, active = true }) {
  const wrap = document.createElement("div");
  wrap.className =
    "recommendations" + (cards.items.length > 3 ? " vertical" : "");
  const count = cards.quantity;
  wrap.innerHTML = cards.items
    .map((d, i) => {
      const diet =
        d.veg_type === "veg"
          ? d.jain_friendly
            ? "Veg · Jain-friendly"
            : "Veg"
          : d.veg_type === "egg"
            ? "Egg"
            : "Non-veg";
      const allergens = d.allergens.length
        ? "Contains " + d.allergens.join(", ").replaceAll("_", " ")
        : "No listed allergens";
      const price = money(d.price * count);
      const action =
        (cards.swap ? "Swap" : "Add") + (count > 1 ? " " + count : "");
      return `<article class="dish-choice">
      <div class="dish-cover" title="${h(d.name)} illustration">${illustration(d)}<b>${i + 1}</b><span class="dish-stars">★ ${d.rating.toFixed(1)}</span></div>
      <div class="dish-facts"><div class="choice-meta"><span class="diet-${d.veg_type}">${diet}</span><span>${icon("clock-3")}${d.eta_minutes} min</span></div>
      <strong>${h(d.name)}</strong><div>${h(d.restaurant)}</div>
      <div class="dish-spice">${icon("flame")}${heatLabels[d.spice_level]} · ${d.spice_level}/5</div>
      <div class="dish-allergens">${h(allergens)}</div></div>
      <div class="dish-footer"><b>${price}${count > 1 ? "<small>" + count + " × " + money(d.price) + "</small>" : ""}</b>
      <button class="action" type="button" data-pick="${i + 1}" data-set="${h(cards.setId)}" aria-label="${action} · ${h(d.name)} · ${price}" ${active ? "" : "disabled"}>${action}${icon("plus")}</button></div>
    </article>`;
    })
    .join("");
  root.append(wrap);
  const note = document.createElement("div");
  note.className = "dish-note";
  note.textContent =
    "Dish illustrations · Kitchen cross-contact is unverified.";
  root.append(note);
}
