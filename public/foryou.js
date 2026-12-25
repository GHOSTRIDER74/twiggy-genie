import { art } from "./explore.js";
import { disc } from "./presentation.js";

// Genie's standing suggestions. The server filters, ranks and gives the reason.
export function createForYou({
  api,
  send,
  icons,
  icon,
  money,
  h,
  notice,
  conversation,
  openMenu,
}) {
  const root = document.getElementById("foryou");
  let data,
    request = 0;
  function basis() {
    const { weather, learned, favourites } = data;
    const from = [
      learned.orders &&
        "your last " +
          (learned.orders === 1 ? "order" : learned.orders + " orders"),
      learned.tastes.length && "your love of " + learned.tastes.join(" and "),
      favourites.length && "your favourite restaurants",
      weather && `the weather (${weather.temp}°C, ${weather.sky})`,
      "the time of day",
    ].filter(Boolean);
    return (
      "Based on " +
      (from.length > 1
        ? from.slice(0, -1).join(", ") + " and " + from.at(-1)
        : from[0]) +
      "."
    );
  }
  const plate = (d) => `<article class="dish-choice">
    <div class="rim">${disc(d)}<span class="dish-stars">★ ${d.rating.toFixed(1)}</span></div>
    <div class="dish-facts"><strong>${h(d.name)}</strong>
    ${d.why ? `<div class="why">${h(d.why)}</div>` : ""}
    <div>${money(d.price)}, ${h(d.restaurant)}, ${d.eta_minutes} min</div></div>
    <button type="button" data-add="${d.id}" aria-label="Add ${h(d.name)}, ${money(d.price)}">Add</button></article>`;
  const place = (r) =>
    `<span class="favourite"><button data-open="${r.id}"><span class="disc">${art(r)}</span><span><strong>${h(r.name)}</strong><span>${h(r.cuisine)}</span></span></button>
    <button data-drop="${r.id}" aria-label="Remove ${h(r.name)} from favourites">${icon("x")}</button></span>`;
  function render() {
    root.innerHTML = `<div class="explore-inner">
      <div class="row foryou-title"><div><h1>For you</h1><p>${h(basis())}</p></div>
      ${data.picks.length ? '<button class="turmeric" data-choose>Let Genie choose</button>' : ""}</div>
      ${
        data.picks.length
          ? `<div class="for-grid">${data.picks.map(plate).join("")}</div>`
          : '<div class="explore-note">No open restaurant has a dish within your limits right now. Raise your budget or relax a filter in Food preferences.<button data-profile>Food preferences</button></div>'
      }
      <h2>Favourite restaurants</h2>
      ${
        data.favourites.length
          ? `<div class="favourites">${data.favourites.map(place).join("")}</div>`
          : "<p>None yet. Tap Favourite on a restaurant’s menu, or tell Genie “my favourite restaurant is…”.</p>"
      }
      <p class="fine">Pictures are illustrations. ${data.weather ? 'Weather by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a>, matched to dish names. ' : ""}Say “forget my preferences” to start fresh.</p>
    </div>`;
    icons();
  }
  async function load() {
    const seq = ++request;
    if (!data)
      root.innerHTML =
        '<div class="explore-note" role="status">Choosing dishes…</div>';
    try {
      const next = await api(
        "for-you?" + new URLSearchParams({ conversation: conversation() }),
      );
      if (seq !== request) return;
      data = next;
      render();
    } catch (e) {
      if (seq === request)
        root.innerHTML = `<div class="explore-note">${h(e.message)}<button data-retry>Retry</button></div>`;
    }
  }
  root.onclick = async (e) => {
    const a = e.target.closest("button")?.dataset;
    if (!a) return;
    if ("retry" in a) return load();
    if ("choose" in a) return send("Suggest something for me");
    if (a.open) return openMenu(a.open);
    if (a.add) {
      const d = data.picks.find((x) => x.id === a.add);
      return send("Add " + d.name + " from " + d.restaurant, {
        restaurant_id: d.restaurant_id,
        dish_id: d.id,
        action: "add",
      });
    }
    if (a.drop)
      try {
        await api("favourites/" + a.drop, { on: false }, "PUT");
        load();
      } catch (err) {
        notice(err.message);
      }
  };
  return { load };
}
