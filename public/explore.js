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
  (v) => v + " · " + heatLabels[v],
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
const star = (n) => `<span class="score">★ ${n.toFixed(1)}</span>`;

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
  let city,
    data,
    menu,
    filters = initial(),
    expanded = false,
    request = 0,
    position = 0;
  async function load(reset = false) {
    const { profile, cities, conversation } = getState();
    if (reset || !city) {
      city = profile.city;
      menu = null;
      filters = initial();
      expanded = false;
      position = 0;
    }
    const seq = ++request;
    const scroll = reset ? 0 : root.scrollTop;
    root.innerHTML =
      '<div class="explore-note" role="status">Finding menus…</div>';
    try {
      const next = await api(
        "explore?" + new URLSearchParams({ city, conversation }),
      );
      if (seq !== request) return;
      data = next;
      root.innerHTML = `<div class="explore-inner">
      <div class="explore-title row"><h1>Explore</h1>
      <label class="city-choice">${icon("map-pin")}<select id="browseCity" aria-label="Browse city">${options(cities)}</select></label></div>
      ${city !== profile.city ? `<div class="browse-warning">Browsing only · Times use the city centre. Delivery is set to ${h(profile.city)}. <button data-profile>Change delivery</button></div>` : ""}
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
        root.scrollTop = 0;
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
      root.scrollTop = scroll;
    } catch (err) {
      if (seq === request)
        root.innerHTML = `<div class="explore-note">${h(err.message)}<button data-retry>Retry</button></div>`;
    }
  }
  function toggle() {
    $("filterPanel").hidden = !expanded;
    $("filtersButton").ariaExpanded = String(expanded);
  }
  function tile({ r, items, eta, price }) {
    return `<button class="venue" data-menu="${r.id}">
      ${art(r)}
      <span class="status ${r.is_open ? "" : "closed"}">${r.is_open ? icon("clock-3") + " " + eta + " min" : "Closed"}</span>
      <span class="venue-copy">
        <span class="row"><strong>${h(r.name)}</strong>${star(r.rating)}</span>
        <span>${h(r.cuisine)} · From ${money(price)}</span>
        <span>${items.length} dishes · ${items.filter((d) => !d.reason).length} available</span>
      </span></button>`;
  }
  function dish(d) {
    return `<article class="menu-item" data-dish="${d.id}">
      <div class="row"><h3>${h(d.name)}</h3>${star(d.rating)}<strong>${money(d.price)}</strong></div>
      <div class="dish-meta"><span class="${d.veg_type}">${dietName[d.veg_type]}</span> · ${d.jain_friendly ? "Jain-friendly" : "Not Jain-friendly"} · ${d.prep_minutes} min prep · ${d.eta_minutes} min ETA</div>
      <div class="heat-meter" aria-label="Spice ${d.spice_level} out of 5">${icon("flame")}${[1, 2, 3, 4, 5].map((n) => `<b class="${n <= d.spice_level ? "lit" : ""}"></b>`).join("")} ${d.spice_level}/5 · ${heatLabels[d.spice_level]}</div>
      <div class="dish-bottom"><div>${d.allergens.length ? "Contains " + h(d.allergens.join(", ").replaceAll("_", " ")) : "No listed allergens"}
      ${d.reason ? `<div class="reason">${h(d.reason)}</div>` : ""}</div>
      <div class="row"><button class="link" data-ask="${d.id}">${icon("sparkles")}Ask Genie</button>
      <button class="add" data-add="${d.id}" ${d.reason ? "disabled" : ""}>${icon("plus")}Add</button></div></div></article>`;
  }
  function suggestions() {
    if (!data.picks.length) return "";
    const cards = data.picks.map((id) => {
      const r = data.restaurants.find((r) => r.dishes.some((d) => d.id === id));
      const d = r.dishes.find((x) => x.id === id);
      return `<button class="pick" data-menu="${r.id}" data-focus="${d.id}"><strong>${h(d.name)}</strong>
      <span>${h(r.name)}</span><span>${money(d.price)} · ${d.eta_minutes} min · Spice ${d.spice_level}/5</span></button>`;
    });
    return `<section class="picks"><h2>${icon("sparkles")}${data.personalized ? "Picked for your tastes" : data.meal ? h(data.meal) + " picks · IST" : "Genie’s picks"}</h2><div>${cards.join("")}</div></section>`;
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
      (selected ? "" : rows.length + " restaurants · ") +
      n +
      (n === 1 ? " dish" : " dishes");
    const empty =
      '<div class="explore-note">No dishes match these filters.<button class="link" data-clear>Clear filters</button></div>';
    $("listings").innerHTML = selected
      ? `<button class="link" data-back>${icon("arrow-left")}Restaurants</button>
      <div class="menu-top">${art(selected)}<div><h2>${h(selected.name)} ${star(selected.rating)}</h2>
        <div>${h(selected.cuisine)} · ${selected.distance_km} km</div>
        <div>${selected.is_open ? "Open" : "Closed"} · ${h(selected.open_hours)}</div></div>
        <button class="action" data-ask="">${icon("sparkles")}Ask Genie</button>
      </div><p class="menu-note">Menu labels cannot verify allergen cross-contact. Availability includes your profile, chat limits and cart.</p>
      ${rows[0]?.items.map(dish).join("") || empty}`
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
      root.scrollTop = 0;
    }
    if (a.menu) {
      position = root.scrollTop;
      menu = a.menu;
      render();
      root.scrollTop = 0;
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
      root.scrollTop = position;
      root
        .querySelector('[data-menu="' + old + '"]')
        ?.focus({ preventScroll: true });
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
    reset() {
      city = null;
      request++;
      if (!root.hidden) load(true);
    },
  };
}
