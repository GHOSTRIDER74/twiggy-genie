// The food questions shared by account setup and the preferences dialog.
import { heatLabels } from "./explore.js";

export const diets = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-veg",
};
const dietHelp = {
  veg: "No meat, fish or egg",
  jain: "Jain-friendly dishes only",
  eggetarian: "Vegetarian plus egg",
  nonveg: "Everything on the menu",
};
export const label = (s) =>
  s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

// Without a profile every answer starts empty, so nothing is assumed. Guests skip
// their name and address. Limits are set later, from Food preferences.
export function profileFields({ cities, allergens }, profile, h, guest) {
  const choice = (type, name, value, text, on, help = "") =>
    '<label class="choice"><input type="' +
    type +
    '" name="' +
    name +
    '" value="' +
    value +
    '" ' +
    (on ? "checked" : "") +
    (type === "radio" ? " required" : "") +
    "><span>" +
    text +
    (help && "<small>" + help + "</small>") +
    "</span></label>";
  const option = (value, text, on) =>
    '<option value="' +
    value +
    '" ' +
    (on ? "selected" : "") +
    ">" +
    text +
    "</option>";
  const text = (name, title, attributes) =>
    "<label>" +
    title +
    '<input name="' +
    name +
    '" ' +
    attributes +
    ' value="' +
    h(profile?.[name] ?? "") +
    '"></label>';
  return (
    (guest
      ? ""
      : text(
          "name",
          "Your name",
          'maxlength="60" autocomplete="name"' + (profile ? "" : " required"),
        )) +
    '<label>Delivery city<select name="city" required>' +
    (profile ? "" : option("", "Choose a city", true)) +
    cities.map((c) => option(c, c, c === profile?.city)).join("") +
    "</select></label>" +
    (guest
      ? ""
      : text(
          "address",
          "Delivery address (use a demo address)",
          'maxlength="240" required',
        )) +
    '<fieldset class="choices diets"><legend>What do you eat?</legend>' +
    Object.entries(diets)
      .map(([k, text]) =>
        choice("radio", "diet", k, text, k === profile?.diet, dietHelp[k]),
      )
      .join("") +
    "</fieldset>" +
    '<fieldset class="choices"><legend>Any allergies?</legend>' +
    allergens
      .map((a) =>
        choice(
          "checkbox",
          "allergens",
          a,
          label(a),
          profile?.allergens.includes(a),
        ),
      )
      .join("") +
    choice(
      "checkbox",
      "none",
      "1",
      "None",
      profile && !profile.allergens.length,
    ) +
    "</fieldset>" +
    (profile ? limits(profile, option) : "")
  );
}
function limits(profile, option) {
  return (
    '<div class="pair"><label>Budget per order (₹)<input type="number" name="budget" min="1" max="100000" placeholder="No limit" value="' +
    (profile.budget ?? "") +
    '"></label><label>Spice limit<select name="max_spice">' +
    option("", "No limit", profile.max_spice == null) +
    heatLabels
      .map((text, i) =>
        option(i, i + "/5, " + text.toLowerCase(), profile.max_spice === i),
      )
      .join("") +
    "</select></label></div>" +
    '<details><summary>Delivery coordinates (optional)</summary><p>Without coordinates, ETA uses the city centre.</p><div class="pair">' +
    ["lat", "lng"]
      .map(
        (k) =>
          "<label>" +
          (k === "lat" ? "Latitude" : "Longitude") +
          '<input type="number" step="any" name="' +
          k +
          '" value="' +
          (profile[k] ?? "") +
          '"></label>',
      )
      .join("") +
    "</div></details>"
  );
}

// "None" and a named allergen cannot both be true.
export function linkAllergies(form) {
  form.addEventListener("change", ({ target }) => {
    if (!target.checked) return;
    if (target.name === "none")
      form
        .querySelectorAll('[name="allergens"]')
        .forEach((box) => (box.checked = false));
    if (target.name === "allergens") form.elements.none.checked = false;
  });
}

export function readProfile(form) {
  const d = new FormData(form);
  const allergens = d.getAll("allergens");
  // An unanswered allergy question must never be read as "no allergies".
  if (!allergens.length && !d.get("none"))
    throw Error("Choose your allergies, or choose None.");
  const p = {
    city: d.get("city"),
    diet: d.get("diet"),
    allergens,
    budget: d.get("budget") ? Number(d.get("budget")) : null,
    address: d.get("address")?.trim() || "City centre",
  };
  if (d.get("name")?.trim()) p.name = d.get("name").trim();
  if (d.get("max_spice")) p.max_spice = Number(d.get("max_spice"));
  if (d.get("lat") || d.get("lng")) {
    if (!d.get("lat") || !d.get("lng")) throw Error("Enter both coordinates.");
    p.lat = Number(d.get("lat"));
    p.lng = Number(d.get("lng"));
  }
  return p;
}
