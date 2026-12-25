import { art } from "./explore.js";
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
  return tiles.indexOf(base(name));
}
// These dishes also have a sharper, larger picture.
const large = {
  "Kadai Paneer": '<span class="photo"></span>',
  "Masala Dosa": '<span class="photo dosa"></span>',
  "Veg Hakka Noodles": '<span class="photo noodles"></span>',
  "Gulab Jamun": '<span class="photo sweet"></span>',
  "Pani Puri": '<span class="cuisine-art art-3"></span>',
  "Hyderabadi Chicken Biryani": '<span class="cuisine-art art-2"></span>',
  "Paneer Butter Masala": '<span class="cuisine-art art-6"></span>',
  "Prawn Curry": '<span class="cuisine-art art-7"></span>',
};
const base = (name) => name.split(" (")[0];
export function disc(d) {
  const tile = dishTile(d.name);
  return (
    '<span class="disc" aria-hidden="true">' +
    (large[base(d.name)] ??
      (tile < 0
        ? art(d)
        : '<span class="plate col-' +
          (tile % 6) +
          " row-" +
          Math.floor(tile / 6) +
          '"></span>')) +
    "</span>"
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

const layout = (n) => "plates " + (n > 3 ? "many" : "n" + n);
const diet = (d) =>
  d.veg_type === "veg"
    ? d.jain_friendly
      ? "Jain-friendly"
      : "Vegetarian"
    : d.veg_type === "egg"
      ? "Contains egg"
      : "Non-veg";

// Four dishes to open with. A dish with a large picture takes the first plate.
export function homePlates(picks, h) {
  const order = picks.toSorted(
    (a, b) => Number(!!large[base(b.name)]) - Number(!!large[base(a.name)]),
  );
  return order
    .slice(0, 4)
    .map(
      (d) =>
        `<button data-prompt="Show me ${h(base(d.name))}">${disc(d)}${h(base(d.name))}</button>`,
    )
    .join("");
}

// Picks go on the table. The conversation keeps a numbered record of them.
export function servePicks(root, cards, { money, h }) {
  const count = cards.quantity;
  root.innerHTML =
    '<div class="' +
    layout(cards.items.length) +
    '">' +
    cards.items
      .map((d, i) => {
        const price = money(d.price * count);
        const action =
          (cards.swap ? "Swap" : "Add") + (count > 1 ? " " + count : "");
        const allergens = d.allergens.length
          ? "Contains " + d.allergens.join(", ").replaceAll("_", " ")
          : "No listed allergens";
        return `<article class="dish-choice">
      <div class="rim">${disc(d)}<b>${i + 1}</b><span class="dish-stars">★ ${d.rating.toFixed(1)}</span></div>
      <div class="dish-facts"><strong>${h(d.name)}</strong>
      <div>${price}${count > 1 ? " for " + count : ""}, ${h(d.restaurant)}, ${d.eta_minutes} min</div>
      ${d.why ? `<div class="why">${h(d.why)}</div>` : ""}
      <div>${diet(d)}, spice ${d.spice_level}/5</div>
      <div class="dish-allergens">${h(allergens)}</div></div>
      <button type="button" data-pick="${i + 1}" data-set="${h(cards.setId)}" aria-label="${action} ${h(d.name)}, ${price}">${action}</button>
    </article>`;
      })
      .join("") +
    "</div>";
}

export function serveDishes(root, title, items, { h }) {
  root.innerHTML =
    (title ? '<h2 class="table-title">' + title + "</h2>" : "") +
    '<div class="' +
    layout(items.length) +
    '">' +
    items
      .map(
        (d) =>
          `<article class="dish-choice"><div class="rim">${disc(d)}</div>
      <div class="dish-facts"><strong>${h(d.name)}</strong><div>${d.quantity > 1 ? d.quantity + " portions" : "1 portion"}</div></div></article>`,
      )
      .join("") +
    "</div>";
}

// Linked orders share the table: one plate per dish, grouped by its order.
export function serveTrip(root, trip, { money, h }) {
  const kept = trip.stops.filter((s) => s.status !== "skipped");
  const said = { placed: "Ordered", now: "Waiting for your yes", next: "Next" };
  const plates = kept.flatMap((s, i) =>
    (s.items ?? [{ name: s.label, cuisine: s.cuisine }]).map((d) => {
      const name = d.quantity > 1 ? d.quantity + " × " + d.name : d.name;
      return `<article class="dish-choice stop-${s.status}">
      <div class="rim">${disc(d)}<b>${s.status === "placed" ? "✓" : i + 1}</b></div>
      <div class="dish-facts"><strong>${h(name[0].toUpperCase() + name.slice(1))}</strong>
      <div>${s.restaurant ? h(s.restaurant) + ", " + money(d.price * d.quantity) : "You choose the dish"}</div>
      <div class="why">${said[s.status]}</div></div></article>`;
    }),
  );
  root.innerHTML = `<h2 class="table-title">${kept.length} orders${trip.partial ? "" : ", " + money(trip.total) + " together"}</h2>
    <div class="${layout(plates.length)} trip">${plates.slice(0, 6).join("")}</div>`;
}

export function listPicks(root, cards, { money, h }) {
  const list = document.createElement("ol");
  list.className = "served";
  list.innerHTML = cards.items
    .map(
      (d, i) =>
        `<li><b>${i + 1}</b><span>${h(d.name)}</span><span>${money(d.price * cards.quantity)}</span>
    <small>${h(d.restaurant)}, ${d.eta_minutes} min, spice ${d.spice_level}/5</small></li>`,
    )
    .join("");
  const note = document.createElement("div");
  note.className = "dish-note";
  note.textContent =
    "Pictures are illustrations. Kitchens may share equipment, so cross-contact isn’t verified.";
  root.append(list, note);
}
