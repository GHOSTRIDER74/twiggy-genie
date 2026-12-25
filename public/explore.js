import { disc } from "./presentation.js";
export const heatLabels = [
  "No heat",
  "Gentle",
  "Mild",
  "Medium",
  "Hot",
  "Fiery",
];
const cuisines = [
  "South Indian",
  "Chinese",
  "Biryani",
  "Street Food",
  "Healthy",
  "Desserts",
  "North Indian",
  "Seafood",
];
const dietName = { veg: "Vegetarian", egg: "Egg", nonveg: "Non-veg" };
const $ = (id) => document.getElementById(id);
const options = (values, format = (v) => v) =>
  values
    .map((v, i) => `<option value="${v}">${format(v, i)}</option>`)
    .join("");
const heatOptions = options(
  [0, 1, 2, 3, 4, 5],
  (v) => v + "/5, " + heatLabels[v].toLowerCase(),
);
const initial = () => ({
  query: "",
  cuisine: "",
  rating: "",
  price: "",
  eta: "",
  heat: "",
  diet: "",
  available: false,
  open: false,
  sort: "rating",
});
export const art = (r) =>
  `<span class="cuisine-art art-${cuisines.indexOf(r.cuisine)}" aria-hidden="true"></span>`;

export function createExplore({
  api,
  send,
  icons,
  escapeHTML: h,
  icon,
  money,
  getState,
}) {
  const root = $("explore");
  // The dishes above and the restaurants below scroll together.
  const stage = $("stage");
  const top = () => root.offsetTop;
  let city,
    data,
    menu,
    filters = initial(),
    expanded = false,
    request = 0,
    position = 0;
  async function load(reset = false, open) {
    if (root.hidden) return;
    const { profile, cities, conversation } = getState();
    // Refresh in place unless the city or the menu on show changes.
    const quiet = !reset && !open && data?.city === (city ?? profile.city);
    if (reset || !city) {
      city = profile.city;
      menu = null;
      filters = initial();
      expanded = false;
      position = 0;
    }
    if (open) {
      if (city !== profile.city) filters = initial();
      city = profile.city;
      menu = open;
    }
    const seq = ++request;
    const scroll = open ? top() : stage.scrollTop;
    if (!quiet)
      root.innerHTML =
        '<div class="explore-note" role="status">Finding menus…</div>';
    try {
      const next = await api(
        "explore?" + new URLSearchParams({ city, conversation }),
      );
      if (seq !== request) return;
      data = next;
      const typing = root.contains(document.activeElement)
        ? document.activeElement.id
        : "";
      const at = quiet ? stage.scrollTop : scroll;
      root.innerHTML = `<div class="explore-inner">
      <div class="explore-title row"><h1>Explore</h1>
      <label class="city-choice">${icon("map-pin")}<select id="browseCity" aria-label="Browse city">${options(cities)}</select></label></div>
      ${city !== profile.city ? `<div class="browse-warning">Browsing only. Times use the city centre. Delivery is set to ${h(profile.city)}. <button data-profile>Change delivery</button></div>` : ""}
      <div class="row discovery">
        <label class="finder">${icon("search")}<input type="search" id="query" aria-label="Search restaurants or dishes" placeholder="Search restaurants or dishes"></label>
        <button id="filtersButton" aria-controls="filterPanel">${icon("sliders-horizontal")}Filters<span id="filterCount"></span></button>
      </div>
      <div id="filterPanel">
        <label>Cuisine<select id="cuisine"><option value="">All cuisines</option>${options([...cuisines].sort())}</select></label>
        <label>Restaurant rating<select id="rating"><option value="">Any rating</option>${options([3.5, 4, 4.5, 4.8], (n) => n + "+ stars")}</select></label>
        <label>Max price (₹)<input type="number" min="0" id="price" placeholder="Any price"></label>
        <label>Max ETA (min)<input type="number" min="0" id="eta" placeholder="Any time"></label>
        <label>Spice level<select id="heat"><option value="">All levels</option>${heatOptions}</select></label>
        <label>Diet<select id="diet"><option value="">All dishes</option><option value="veg">Vegetarian</option><option value="jain">Jain-friendly</option><option value="egg">Egg</option><option value="nonveg">Non-veg</option></select></label>
        <label class="check"><input id="open" type="checkbox">Open now</label>
        <label class="check"><input id="available" type="checkbox">Can add to cart</label>
      </div>
      <div id="resultBar" class="row"><span id="found" role="status"></span><button data-clear class="link">Reset</button><div class="spacer"></div>
      <select id="sort" aria-label="Sort results"><option value="rating">Top rated</option><option value="eta">Fastest</option><option value="price">Lowest price</option></select></div>
      <div id="listings"></div></div>`;
      $("browseCity").value = city;
      $("browseCity").onchange = (e) => {
        city = e.target.value;
        filters = initial();
        position = 0;
        menu = null;
        stage.scrollTop = top();
        load();
      };
      for (const key of Object.keys(filters)) {
        const el = $(key);
        const prop = el.type === "checkbox" ? "checked" : "value";
        el[prop] = filters[key];
        el.oninput = () => {
          filters[key] = el[prop];
          render();
        };
      }
      $("filtersButton").onclick = () => {
        expanded = !expanded;
        toggle();
      };
      toggle();
      render();
      stage.scrollTop = at;
      if (typing) $(typing)?.focus({ preventScroll: true });
    } catch (err) {
      if (seq === request && !quiet)
        root.innerHTML = `<div class="explore-note">${h(err.message)} <button data-retry>Retry</button></div>`;
    }
  }
  function toggle() {
    $("filterPanel").hidden = !expanded;
    $("filtersButton").ariaExpanded = String(expanded);
  }
  const available = (items) => {
    const n = items.filter((d) => !d.reason).length;
    return n === items.length
      ? n + " dishes"
      : n + " of " + items.length + " dishes fit you";
  };
  function tile({ r, items, eta, price }) {
    return `<button class="venue" data-menu="${r.id}">
      <span class="rim"><span class="disc">${art(r)}</span><span class="dish-stars">★ ${r.rating.toFixed(1)}</span></span>
      <span class="venue-copy"><strong>${h(r.name)}</strong>
        <span>${h(r.cuisine)}, from ${money(price)}</span>
        <span class="${r.is_open ? "" : "closed"}">${r.is_open ? eta + " min, " + available(items) : "Closed now"}</span>
      </span></button>`;
  }
  function dish(d) {
    const diet = [
      dietName[d.veg_type],
      d.jain_friendly && "Jain-friendly",
      d.allergens.length
        ? "contains " + d.allergens.join(", ").replaceAll("_", " ")
        : "no listed allergens",
    ];
    return `<article class="menu-item" data-dish="${d.id}">
      ${disc(d)}
      <div class="menu-copy"><h3>${h(d.name)}</h3>
      <div>★ ${d.rating.toFixed(1)}, ${d.eta_minutes} min (${d.prep_minutes} to cook)</div>
      <div>${h(diet.filter(Boolean).join(", "))}</div>
      <div class="heat-meter" aria-label="Spice ${d.spice_level} out of 5">${[1, 2, 3, 4, 5].map((n) => `<b class="${n <= d.spice_level ? "lit" : ""}"></b>`).join("")} Spice ${d.spice_level}/5</div>
      ${d.reason ? `<div class="reason">${h(d.reason)}</div>` : ""}</div>
      <div class="menu-act"><strong>${money(d.price)}</strong>
      <button class="add" data-add="${d.id}" aria-label="Add ${h(d.name)}" ${d.reason ? "disabled" : ""}>Add</button>
      <button class="link" data-ask="${d.id}" aria-label="Ask Genie about ${h(d.name)}">Ask Genie</button></div></article>`;
  }
  function suggestions() {
    if (!data.picks.length) return "";
    const cards = data.picks.map((id) => {
      const r = data.restaurants.find((r) => r.dishes.some((d) => d.id === id));
      const d = r.dishes.find((x) => x.id === id);
      return `<button class="pick" data-menu="${r.id}" data-focus="${d.id}">${disc(d)}<span><strong>${h(d.name)}</strong>
      <span>${money(d.price)}, ${d.eta_minutes} min</span><span>${h(r.name)}</span></span></button>`;
    });
    return `<section class="picks"><h2>${data.personalized ? "Picked for your tastes" : data.meal ? h(data.meal) + " picks" : "Genie’s picks"}</h2><div>${cards.join("")}</div></section>`;
  }
  function render() {
    const f = filters,
      q = f.query.toLowerCase().trim();
    const count = Object.keys(f).filter(
      (k) => k !== "query" && k !== "sort" && f[k] !== initial()[k],
    ).length;
    $("filterCount").textContent = count || "";
    const filtered = !!(q || count || f.sort !== "rating");
    $("resultBar").querySelector("button").hidden = !filtered;
    const rows = [];
    const compare = (a, b) =>
      f.sort === "rating"
        ? b.rating - a.rating
        : f.sort === "price"
          ? a.price - b.price
          : a.eta - b.eta;
    const selected = data.restaurants.find((r) => r.id === menu);
    for (const r of selected ? [selected] : data.restaurants) {
      if (
        (f.cuisine && r.cuisine !== f.cuisine) ||
        r.rating < Number(f.rating) ||
        (f.open && !r.is_open)
      )
        continue;
      const items = r.dishes.filter(
        (d) =>
          [d.name, r.cuisine, r.name].some((v) =>
            v.toLowerCase().includes(q),
          ) &&
          (!f.available || !d.reason) &&
          (f.heat === "" || d.spice_level === Number(f.heat)) &&
          (f.price === "" || d.price <= Number(f.price)) &&
          (f.eta === "" || d.eta_minutes <= Number(f.eta)) &&
          (!f.diet ||
            (f.diet === "jain"
              ? d.jain_friendly && d.veg_type === "veg"
              : d.veg_type === f.diet)),
      );
      if (!items.length) continue;
      items.sort((a, b) =>
        f.sort === "eta" ? a.eta_minutes - b.eta_minutes : compare(a, b),
      );
      rows.push({
        r,
        items,
        rating: r.rating,
        eta: Math.min(...items.map((d) => d.eta_minutes)),
        price: Math.min(...items.map((d) => d.price)),
      });
    }
    rows.sort(
      (a, b) => Number(b.r.is_open) - Number(a.r.is_open) || compare(a, b),
    );
    const n = rows.reduce((n, row) => n + row.items.length, 0);
    $("found").textContent =
      (selected ? "" : rows.length + " restaurants, ") +
      n +
      (n === 1 ? " dish" : " dishes");
    const empty =
      '<div class="explore-note">No dishes match these filters.<button class="link" data-clear>Clear filters</button></div>';
    $("listings").innerHTML = selected
      ? `<button class="link" data-back>${icon("arrow-left")}Restaurants</button>
      <div class="menu-top"><span class="rim"><span class="disc">${art(selected)}</span></span><div><h2>${h(selected.name)}</h2>
        <div>★ ${selected.rating.toFixed(1)}, ${h(selected.cuisine)}, ${selected.distance_km} km away</div>
        <div>${selected.is_open ? "Open" : "Closed now"}, ${h(selected.open_hours)}</div></div>
        <span class="menu-acts"><button class="action" data-heart aria-pressed="${data.favourites.includes(selected.id)}">${icon("heart")}Favourite</button>
        <button class="action" data-ask="">Ask Genie</button></span>
      </div><p class="menu-note">Dishes you can add fit your preferences, chat limits and cart. Cross-contact between dishes isn’t verified.${selected.separate ? " Your cart is with another restaurant, so a dish from here waits as your next order." : ""}</p>
      <div class="menu-sheet">${rows[0]?.items.map(dish).join("") || empty}</div>`
      : `${!filtered ? suggestions() : ""}<h2>Restaurants in ${h(city)}</h2>${rows.length ? `<div class="venue-grid">${rows.map(tile).join("")}</div>` : empty}`;
    icons();
  }
  root.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const a = b.dataset;
    if ("retry" in a) return load();
    if ("clear" in a) {
      filters = initial();
      for (const k in filters)
        $(k)[$(k).type === "checkbox" ? "checked" : "value"] = filters[k];
      render();
      stage.scrollTop = top();
    }
    if (a.menu) {
      position = stage.scrollTop;
      menu = a.menu;
      render();
      stage.scrollTop = top();
      if (a.focus) {
        const el = root.querySelector('[data-dish="' + a.focus + '"]');
        el.classList.add("highlight");
        el.scrollIntoView({ block: "center" });
        el.querySelector("button").focus({ preventScroll: true });
      } else root.querySelector("[data-back]").focus({ preventScroll: true });
    }
    if ("back" in a) {
      const old = menu;
      menu = null;
      render();
      stage.scrollTop = position;
      root
        .querySelector('[data-menu="' + old + '"]')
        ?.focus({ preventScroll: true });
    }
    if ("heart" in a) {
      const on = b.ariaPressed !== "true";
      b.ariaPressed = String(on);
      api("favourites/" + menu, { on }, "PUT")
        .then((r) => (data.favourites = r.favourites))
        .catch(() => (b.ariaPressed = String(!on)));
    }
    if (a.add || "ask" in a) {
      const r = data.restaurants.find((x) => x.id === menu);
      const d = r.dishes.find((x) => x.id === (a.add || a.ask));
      send(
        (a.add ? "Add " : "Tell me about ") +
          (d ? d.name + " from " : "") +
          r.name,
        { restaurant_id: r.id, dish_id: d?.id, action: a.add ? "add" : "ask" },
      );
    }
  };
  return {
    load,
    // Leave an open menu once the conversation moves on.
    home() {
      menu = null;
      position = 0;
    },
    reset() {
      city = null;
      request++;
      load(true);
    },
  };
}
