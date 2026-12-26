import {
  disc,
  homePlates,
  listPicks,
  serveDishes,
  servePicks,
  serveTrip,
  timeline,
} from "./presentation.js";
import { groupUI } from "./groups.js";
import { createExplore, heatLabels } from "./explore.js";
import { proseBuffer } from "./stream.js";
import { createForYou } from "./foryou.js";
import { talkMode } from "./talk.js";
import { dictation, OWN, speaker, spokenReply } from "./voice.js";
import { createGate } from "./gate.js";
import {
  diets,
  label,
  linkAllergies,
  profileFields,
  readProfile,
} from "./profile-form.js";
const $ = (id) => document.getElementById(id);
const escapeHTML = (value) =>
  String(value).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const money = (n) => "₹" + n.toLocaleString("en-IN");
const icon = (name) => '<i data-icon="' + name + '"></i>';
function icons() {
  document
    .querySelectorAll("[data-icon]")
    .forEach((el) =>
      el.style.setProperty("--icon", "url(/icons/" + el.dataset.icon + ".svg)"),
    );
}
icons();
let signed = false,
  conversation = sessionStorage.conversation ?? crypto.randomUUID(),
  busy = false,
  options,
  profile,
  cart,
  orders = [],
  picks = null,
  trip,
  stream,
  noticeTimer;
const speech = speaker(notice, async (text, signal) => {
  const r = await fetch("/api/speech", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Twiggy-Web": "1" },
    body: JSON.stringify({ text: text.slice(0, 700) }),
    signal,
  });
  return r.status === 200 ? r.blob() : undefined;
});
const mic = dictation({
  input: $("input"),
  button: $("mic"),
  composer: $("composer"),
  status: $("listening"),
  notice,
  // Stop talking first, or the microphone hears Genie.
  onStart: () => speech.stop(),
});
const talk = talkMode({
  bar: $("talkBar"),
  button: $("talk"),
  mic,
  speech,
  send: (text) => send(text),
  notice,
});
const groups = groupUI({
  api,
  icons,
  icon,
  money,
  h: escapeHTML,
  profile: () => profile,
  diets,
  preferences,
  switchCity: (city) => saveProfile({ ...profile, city }),
  chat: () => send("Show group cart"),
});
function notice(message) {
  $("notice").textContent = message;
  $("notice").hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($("notice").hidden = true), 4000);
}
async function api(path, body, method = body ? "POST" : "GET", signal) {
  const r = await fetch("/api/" + path, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: {
      "Content-Type": "application/json",
      "X-Twiggy-Web": "1",
    },
    signal,
  });
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith("auth/")) {
      sessionStorage.clear();
      location.reload();
    }
    const data = await r.json().catch(() => null);
    const message = data?.message ?? "Please try again in a moment.";
    const problem = Error(
      r.status >= 500 && data?.requestId
        ? message + " Reference " + data.requestId
        : message,
    );
    problem.code = data?.code;
    problem.retryAfter = Number(r.headers.get("Retry-After")) || 0;
    throw problem;
  }
  return ["chat", "events"].includes(path)
    ? r
    : r.status === 204
      ? null
      : r.json();
}
async function lines(response, handle) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let partial = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const list = (partial + value).split("\n");
    partial = list.pop();
    list.filter(Boolean).forEach(handle);
  }
}
function showProfile() {
  $("city").textContent = profile.city;
  const avoid = profile.allergens.map((a) => "no " + label(a).toLowerCase());
  $("diet").textContent = [diets[profile.diet], ...avoid].join(", ");
  $("promise").textContent =
    "Tell me what sounds good. I only suggest dishes that fit " +
    (avoid.length
      ? "your diet and list none of your allergens."
      : "your diet.");
  $("account").querySelector("span").textContent = signed
    ? profile.name?.split(" ")[0] || "Account"
    : "Guest";
  $("account").ariaLabel = signed ? "Account" : "Guest session";
  $("tags").innerHTML =
    '<span class="pill">' +
    diets[profile.diet] +
    "</span>" +
    (profile.max_spice == null
      ? ""
      : '<span class="pill">' +
        (profile.max_spice === 0
          ? "No heat"
          : "Spice up to " + profile.max_spice + "/5") +
        "</span>") +
    profile.allergens
      .map((a) => '<span class="pill">No ' + label(a) + "</span>")
      .join("");
  $("budget").innerHTML =
    "Budget per order <strong>" +
    (profile.budget == null ? "No limit" : money(profile.budget)) +
    "</strong>";
}
// Opening plates come from menus this diner can order from right now.
let platesFor = 0;
async function showPlates() {
  const request = ++platesFor;
  const { picks } = await api("for-you?conversation=" + conversation).catch(
    () => ({ picks: [] }),
  );
  if (request === platesFor)
    $("prompts").innerHTML = homePlates(picks, escapeHTML);
}
async function showWeather() {
  const { weather } = await api("weather").catch(() => ({}));
  $("weather").hidden = !weather;
  if (weather)
    $("weather").innerHTML =
      weather.temp + "°C<span>, " + escapeHTML(weather.sky) + "</span>";
}
function showCart(c) {
  // Chat and the event stream can deliver the same revision. Keep focus and
  // avoid replaying entry animations when only a delivery status changed.
  if (!c || (cart && c.revision <= cart.revision)) return;
  if (cart && cart.revision !== c.revision) {
    $("count").classList.remove("pop");
    void $("count").offsetWidth;
    $("count").classList.add("pop");
  }
  cart = c;
  const count = c.items.reduce((n, d) => n + d.quantity, 0);
  $("count").textContent = count;
  $("clear").hidden = !count;
  $("cart").innerHTML = !count
    ? '<div class="empty"><img src="/bag.svg" alt=""><h3>Your cart is empty</h3><p>Ask Genie for a meal, or add a dish from Explore.</p></div>'
    : "<h3>" +
      escapeHTML(c.restaurant.name) +
      '</h3><div class="subtle">' +
      c.eta_minutes +
      " min to " +
      escapeHTML(profile.address) +
      "</div>" +
      c.items
        .map(
          (d) =>
            '<div class="line"><strong>' +
            escapeHTML(d.name) +
            "</strong><p>" +
            label(d.veg_type) +
            ", spice " +
            d.spice_level +
            "/5. " +
            (d.allergens.length
              ? "Contains " + d.allergens.map(label).join(", ").toLowerCase()
              : "No listed allergens") +
            '</p><div class="row"><span class="qty"><button aria-label="Decrease quantity" data-step="-1" data-id="' +
            d.id +
            '">−</button>' +
            d.quantity +
            '<button aria-label="Increase quantity" data-step="1" data-id="' +
            d.id +
            '">+</button></span><strong>' +
            money(d.quantity * d.price) +
            "</strong></div></div>",
        )
        .join("") +
      '<div class="row total">Total<span>' +
      money(c.total) +
      '</span></div><button class="primary" data-prompt="Review my cart">Review order</button>';
  showBar();
  setTable();
}
function showBar() {
  const count = cart?.items.length;
  $("orderBar").hidden = !count;
  document.body.classList.toggle("has-order", !!count);
  const waiting = trip?.stops.filter((s) => s.status === "next") ?? [];
  $("nextOrders").hidden = !waiting.length;
  $("nextOrders").innerHTML =
    "<h3>Next orders</h3>" +
    waiting
      .map(
        (s) =>
          '<div class="row"><span><strong>' +
          escapeHTML(s.label) +
          "</strong><span>" +
          (s.restaurant
            ? escapeHTML(s.restaurant) + ", " + money(s.total)
            : "You choose the dish") +
          '</span></span><button data-prompt="Drop the ' +
          escapeHTML(s.label) +
          ' order">Drop</button></div>',
      )
      .join("");
  if (!count) return;
  $("orderBar").innerHTML =
    '<button class="open" aria-controls="side" aria-label="Open cart"><span class="stack">' +
    cart.items.slice(0, 3).map(disc).join("") +
    "</span><span><strong>" +
    cart.items
      .map(
        (d) => (d.quantity > 1 ? d.quantity + " × " : "") + escapeHTML(d.name),
      )
      .join(", ") +
    "</strong>" +
    escapeHTML(cart.restaurant.name) +
    ", " +
    cart.eta_minutes +
    " min" +
    (waiting.length
      ? ". Then " +
        waiting.map((s) => escapeHTML(s.restaurant ?? s.label)).join(", ")
      : "") +
    '</span></button><span class="sum">' +
    money(cart.total) +
    '</span><button class="primary" data-prompt="Review my cart">Review order</button>';
  $("orderBar").querySelector(".open").onclick = openSide;
}
// The table shows Genie's picks first, then the cart, then what is on its way.
function setTable(next = picks) {
  picks = next;
  const tools = { money, h: escapeHTML };
  const talking = $("welcome").hidden;
  const coming = orders
    .filter((o) => tracked.has(o.order_id))
    .slice(0, 3)
    .flatMap((o) => o.items);
  const items = cart?.items.length ? cart.items : coming.length ? coming : null;
  // Linked orders stay on the table until the last one is placed.
  const linked =
    trip &&
    talking &&
    trip.stops.some((s) => s.status === "next" || s.status === "now")
      ? trip
      : null;
  const key = JSON.stringify(picks ?? linked ?? [talking, items]);
  if ($("served").dataset.key === key) return;
  $("served").dataset.key = key;
  const plated = picks || linked || (talking && items);
  $("prompts").hidden = !!plated;
  $("served").hidden = !plated;
  $("plates").classList.toggle("serving", !!picks);
  document.body.classList.toggle("talking", talking);
  if (picks) servePicks($("served"), picks, tools);
  else if (linked) serveTrip($("served"), linked, tools);
  else if (plated)
    serveDishes(
      $("served"),
      cart?.items.length ? "In your cart" : "",
      merged(items),
      tools,
    );
}
// Group orders can list one dish under several diners.
function merged(items) {
  const dishes = new Map();
  for (const d of items) {
    const same = dishes.get(d.name);
    dishes.set(d.name, {
      ...d,
      quantity: d.quantity + (same?.quantity ?? 0),
    });
  }
  return [...dishes.values()].slice(0, 6);
}
const placeOf = (o) =>
  escapeHTML(o.restaurant.name) + (o.group_id ? " group order" : "");
function orderHTML(o) {
  return (
    '<div class="line" data-order="' +
    escapeHTML(o.order_id) +
    '" data-status="' +
    escapeHTML(o.status) +
    '"><strong>' +
    placeOf(o) +
    ", " +
    money(o.total) +
    "</strong><p>" +
    o.items
      .map(
        (d) =>
          (d.diner ? escapeHTML(d.diner) + ": " : "") +
          d.quantity +
          " × " +
          escapeHTML(d.name),
      )
      .join(", ") +
    "</p>" +
    label(o.status.toLowerCase()) +
    ", placed " +
    new Date(o.placed_at).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
    }) +
    timeline(o.status) +
    "</div>"
  );
}
const finished = (o) => ["DELIVERED", "CANCELLED"].includes(o.status);
// Orders on the table: everything on its way, plus those that just finished.
const tracked = new Map();
function showOrders(list) {
  orders = list;
  const recent = orders.some((o) => !o.group_id && o.status !== "CANCELLED");
  $("usual").dataset.prompt = recent
    ? "My usual"
    : "What should I eat right now?";
  $("usual").textContent = recent ? "My usual" : "Picks for now";
  const changed = [];
  for (const o of list) {
    const known = tracked.get(o.order_id);
    if (known === o.status || (!known && finished(o))) continue;
    tracked.set(o.order_id, o.status);
    changed.push({ o, known });
  }
  if (!changed.length) return;
  if ($("dialog").open && $("content").querySelector(".order-history")) {
    const rows = $("content").querySelector(".order-history");
    for (const element of [...rows.children]) {
      const order = list.find((o) => o.order_id === element.dataset.order);
      if (order && element.dataset.status !== order.status)
        element.outerHTML = orderHTML(order);
    }
  }
  const arrived = changed.some(({ o, known }) => o.joined && !known);
  if (arrived) $("welcome").hidden = true;
  showTracking();
  // A joined order was placed by someone else, so its first card is news too.
  for (const { o, known } of changed) if (known || o.joined) announce(o);
  icons();
}
function showTracking() {
  $("tracking").innerHTML = orders
    .filter((o) => tracked.has(o.order_id))
    .slice(0, 3)
    .map(
      (o) =>
        '<div class="track order-progress ' +
        (o.status === "CANCELLED" ? "cancelled" : "") +
        '"><div><div class="status-title">' +
        label(o.status.toLowerCase()) +
        "</div><p>" +
        placeOf(o) +
        ", " +
        money(o.total) +
        (o.joined ? ". Your host manages it." : ". Simulated delivery.") +
        "</p></div>" +
        timeline(o.status) +
        (!o.joined && ["PLACED", "ACCEPTED"].includes(o.status)
          ? '<button class="action" data-prompt="Cancel my order from ' +
            escapeHTML(o.restaurant.name) +
            '">Cancel order</button>'
          : "") +
        "</div>",
    )
    .join("");
  icons();
  setTable();
}
function clearFinished() {
  let any = false;
  for (const o of orders)
    if (finished(o) && tracked.delete(o.order_id)) any = true;
  if (any) showTracking();
}
function announce(o) {
  const update = document.createElement("div");
  update.className = "track";
  const scroll = $("scroll");
  const pinned =
    scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 140;
  update.textContent =
    o.restaurant.name +
    (o.group_id ? " group order" : "") +
    ": " +
    label(o.status.toLowerCase()).toLowerCase();
  $("messages")
    .querySelector('[data-order="' + o.order_id + '"]')
    ?.remove();
  update.dataset.order = o.order_id;
  update.insertAdjacentHTML("beforeend", timeline(o.status));
  $("messages").append(update);
  if (pinned) bottom();
}
async function listen() {
  stream?.abort();
  const controller = (stream = new AbortController());
  while (!controller.signal.aborted) {
    let delay = 3;
    try {
      await lines(
        await api("events", null, "GET", controller.signal),
        (line) => {
          if (!line.startsWith("data: ")) return;
          const e = JSON.parse(line.slice(6));
          const changed = cart && cart.revision < e.cart.revision;
          showCart(e.cart);
          if (changed && !busy) explore.load();
          showOrders(e.orders);
          groups.update(e.group);
          syncGroup(e.group);
        },
      );
    } catch (e) {
      if (controller.signal.aborted) return;
      delay = Math.max(delay, e.retryAfter || 0);
    }
    await new Promise((r) => setTimeout(r, delay * 1000));
  }
}
// A long reply starts at its question, also after the table changes height.
let anchor;
function settle() {
  const box = $("scroll");
  box.scrollTop = anchor?.isConnected
    ? Math.min(box.scrollHeight, anchor.offsetTop - box.offsetTop - 12)
    : box.scrollHeight;
}
function bottom() {
  anchor = undefined;
  $("scroll").scrollTop = $("scroll").scrollHeight;
}
let chatGroup,
  groupVersion,
  groupFetch = 0;
async function syncGroup(marker) {
  if (!chatGroup?.id) return;
  const version = JSON.stringify(marker);
  if (version && groupVersion === version) return;
  groupVersion = version;
  const request = ++groupFetch;
  const box = $("groupMini");
  try {
    const { group: g } = await api("groups/current");
    if (request !== groupFetch) return;
    if (!g || g.id !== chatGroup?.id) {
      box.textContent = "Group unavailable. Switch back to your personal cart.";
      return;
    }
    box.innerHTML =
      '<div class="row"><strong>Group cart</strong><span class="spacer"></span><span class="g-role">' +
      (g.host ? "Host" : "Guest") +
      "</span></div>" +
      "<p>" +
      escapeHTML(g.restaurant.name) +
      ", " +
      g.members.length +
      " joined</p>" +
      g.cart.items
        .map(
          (d) =>
            '<div class="row"><span>' +
            escapeHTML(d.diner) +
            ": " +
            d.quantity +
            " × " +
            escapeHTML(d.name) +
            '</span><span class="spacer"></span><b>' +
            money(d.price * d.quantity) +
            "</b></div>",
        )
        .join("") +
      '<button class="action">Open group, ' +
      money(g.cart.total) +
      "</button>";
    box.querySelector("button").onclick = groups.open;
  } catch {
    if (request === groupFetch)
      box.textContent = "Open My group to refresh your shared cart.";
  }
}
function showScope(group) {
  const changed = group?.id !== chatGroup?.id;
  chatGroup = group;
  $("groupMini").hidden = !group?.id;
  document.querySelector(".sideHead h2").textContent = group?.id
    ? "Personal cart"
    : "Your cart";
  if (changed) {
    groupFetch++;
    $("groupMini").replaceChildren();
    if (group?.id) syncGroup();
  }
  $("chatGroup").hidden = !group;
  $("soloQuick").hidden = !!group;
  $("seeShared").hidden = !group?.id;
  $("openShared").querySelector("span").textContent = group?.name ?? "";
  $("input").placeholder = group
    ? "Ask Genie about your group"
    : "Ask Genie for a meal";
}
$("openShared").onclick = groups.open;
function reset() {
  showScope(null);
  conversation = sessionStorage.conversation = crypto.randomUUID();
  mic.stop();
  speech.stop();
  $("messages").replaceChildren();
  $("welcome").hidden = false;
  $("input").value = "";
  $("scroll").scrollTop = 0;
  talk.stop();
  trip = undefined;
  setTable(null);
  if (!$("foryou").hidden) forYou.load();
  $("stage").scrollTop = 0;
  showPlates();
  explore.reset();
}
const phone = matchMedia("(max-width: 820px)");
function openSide() {
  $("side").classList.add("open");
  $("closeCart").focus();
}
function closeSide() {
  if (!$("side").classList.contains("open")) return;
  const inside = $("side").contains(document.activeElement);
  $("side").classList.remove("open");
  if (inside) $("openCart").focus();
}
function promptButton(text, prompt, style = "action") {
  const button = document.createElement("button");
  button.className = style;
  button.textContent = text;
  button.dataset.prompt = prompt;
  return button;
}
const explore = createExplore({
  api,
  send,
  icons,
  escapeHTML,
  icon,
  money,
  getState: () => ({ profile, conversation, cities: options.cities }),
});
const forYou = createForYou({
  api,
  send,
  icons,
  icon,
  money,
  h: escapeHTML,
  notice,
  conversation: () => conversation,
  openMenu(id) {
    switchView("explore", id);
  },
});
function switchView(view, menu) {
  const browse = view !== "chat";
  if (browse || phone.matches) closeSide();
  if (browse && phone.matches) mic.stop();
  document.body.classList.toggle("browsing", browse);
  $("plates").hidden = browse;
  // A wide screen keeps the restaurants below Genie's dishes.
  $("explore").hidden = browse ? view !== "explore" : phone.matches;
  $("foryou").hidden = view !== "foryou";
  $("chatTab").ariaPressed = String(!browse);
  $("exploreTab").ariaPressed = String(view === "explore");
  $("forYouTab").ariaPressed = String(view === "foryou");
  $("stage").scrollTop = 0;
  if (view === "explore") explore.load(false, menu);
  if (view === "foryou") forYou.load();
}
phone.onchange = () => {
  if ($("chatTab").ariaPressed !== "true" || !profile) return;
  $("explore").hidden = phone.matches;
  explore.load();
};
$("chatTab").onclick = () => switchView("chat");
$("exploreTab").onclick = () => {
  if (!busy) switchView("explore");
};
$("forYouTab").onclick = () => {
  if (!busy) switchView("foryou");
};
async function send(text, exploreTarget, personal, pick) {
  if (busy || !text.trim() || !profile) return;
  const invite = text
    .trim()
    .match(/^(?:join\s+)?(https?:\/\/[^\s#]+)\/#join=([\w-]{32})$/i);
  const joining = invite && invite[1] === location.origin;
  if (joining) text = "Join group order";
  busy = true;
  if ($("speech").ariaPressed === "true") speech.unlock();
  if (!exploreTarget) explore.home();
  mic.stop();
  speech.stop();
  talk.thinking();
  switchView("chat");
  $("exploreTab").disabled = $("forYouTab").disabled = true;
  $("send").disabled = $("reset").disabled = true;
  $("input").value = "";
  $("input").style.height = "auto";
  $("welcome").hidden = true;
  $("messages")
    .querySelectorAll("button")
    .forEach((b) => b.remove());
  $("served")
    .querySelectorAll("button")
    .forEach((b) => (b.disabled = true));
  clearFinished();
  const sent = document.createElement("div"),
    reply = document.createElement("div");
  sent.className = "sent";
  sent.textContent = /#join=/i.test(text) ? "Group invitation" : text;
  reply.className = "reply generating";
  reply.innerHTML =
    '<div class="text"></div><div class="row"></div><details><summary>Checking your preferences</summary><div class="trace"></div></details>';
  const output = reply.querySelector(".text"),
    actions = reply.querySelector(".row"),
    summary = reply.querySelector("summary");
  $("messages").append(sent, reply);
  document.body.classList.add("talking");
  bottom();
  let count = 0,
    source = "";
  let finished,
    receiptText = "";
  const prose = document.createElement("div"),
    receipt = document.createElement("div");
  prose.className = "prose";
  receipt.className = "receipt";
  output.append(prose, receipt);
  const scroller = $("scroll");
  const nearBottom = () =>
    scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 140;
  const follow = () => {
    if (nearBottom()) bottom();
  };
  const buffer = proseBuffer(prose, follow);
  try {
    await lines(
      await api("chat", {
        text,
        conversation,
        explore: exploreTarget,
        personal,
        pick,
        expectedGroup: chatGroup?.id ?? (chatGroup ? "setup" : ""),
      }),
      (line) => {
        const e = JSON.parse(line);
        if (e.type === "tool") summary.textContent = label(e.name);
        if (e.type === "result") {
          count++;
          const step = document.createElement("div");
          step.textContent =
            (e.ok ? "✓ " : "× ") +
            label(e.name) +
            (e.count != null ? " · " + e.count + " matches" : "") +
            (e.total != null ? " · " + money(e.total) : "") +
            " · " +
            e.ms +
            " ms";
          reply.querySelector(".trace").append(step);
        }
        if (e.type === "intent") {
          const {
            dish,
            cuisine,
            portions,
            budget,
            max_eta,
            priority,
            goals,
            occasion,
          } = e.search;
          const step = document.createElement("div");
          step.textContent = [
            portions + " × " + (dish || cuisine || "menu item"),
            budget != null && "up to " + money(budget),
            max_eta && max_eta + " min",
            priority,
            goals?.join(", "),
            occasion,
          ]
            .filter(Boolean)
            .join(" · ");
          reply.querySelector(".trace").append(step);
        }
        if (e.type === "model") {
          if (e.retry && e.phase === "writing") {
            buffer.reset();
            reply.classList.remove("streaming");
          }
          const step = document.createElement("div");
          step.textContent =
            (e.retry ? "Retry · " : "") +
            (e.phase === "writing" ? "Writing · " : "Food intent · ") +
            e.model;
          reply.querySelector(".trace").append(step);
          summary.textContent =
            e.phase === "matching"
              ? "Understanding your request"
              : "Writing with " + e.model;
        }
        if (e.type === "fallback") {
          buffer.reset();
          source = "Menu only";
        }
        if (e.type === "delta") {
          if (e.source === "model") {
            reply.classList.add("streaming");
            buffer.push(e.text);
          } else receiptText += e.text.trimStart();
        }
        if (e.type === "done") finished = e;
        if (e.type !== "delta") follow();
      },
    );
    if (!finished)
      throw Error(
        "The response was interrupted. Review the cart before retrying.",
      );
    const e = finished;
    if (e.kind === "error") {
      buffer.reset();
      receiptText = "";
    }
    // Group replies name other people, so they stay with the device's voice.
    const aloud = { device: !!(e.shared || e.group) };
    if (talk.on) talk.speak(spokenReply(e), aloud);
    else if ($("speech").ariaPressed === "true")
      speech.say(spokenReply(e), undefined, aloud);
    await buffer.finish();
    const pinned = nearBottom();
    receipt.textContent = e.cards?.lead || receiptText || e.text;
    if (e.cards) {
      listPicks(receipt, e.cards, { money, h: escapeHTML });
      closeSide();
    }
    summary.textContent = [
      count + " tool call" + (count === 1 ? "" : "s"),
      e.model || source,
    ]
      .filter(Boolean)
      .join(", ");
    reply.querySelector("details").hidden = !count && !e.model;
    trip = e.trip;
    showCart(e.cart);
    showBar();
    setTable(e.cards ?? null);
    showScope(e.group);
    // Limits set in the chat change what can be added from a menu.
    explore.load();
    if (joining) groups.join(invite[2]);
    if (e.groupInvite) groups.rememberInvite(e.groupInvite);
    if (e.groupInvite || e.copyInvite) {
      const id = e.group?.id;
      if (groups.hasLink(id)) {
        const button = document.createElement("button");
        button.className = "primary";
        button.textContent = "Copy invite link";
        button.onclick = async () => {
          if (await groups.copyInvite(id))
            notice("Link copied. Share privately.");
        };
        actions.append(button);
      }
    }
    if (e.order) {
      closeSide();
      showOrders([
        e.order,
        ...orders.filter((o) => o.order_id !== e.order.order_id),
      ]);
    }
    if (e.kind === "preview" || e.kind === "challenge")
      actions.append(
        promptButton(
          e.kind === "preview" ? "Yes, place order" : "Yes, confirm again",
          "yes",
          "primary",
        ),
        promptButton("Not now", "no"),
      );
    if (!e.cards)
      e.options?.forEach((name, i) =>
        actions.append(promptButton(name, "Option " + (i + 1))),
      );
    e.prompts?.forEach((text) => actions.append(promptButton(text, text)));
    if (e.shared && e.group && !["preview", "challenge"].includes(e.kind)) {
      const button = document.createElement("button");
      button.className = "action";
      button.textContent = e.group.id ? "Open group" : "Browse restaurants";
      button.onclick = groups.open;
      actions.append(button);
    }
    if (e.browse) actions.append(promptButton(e.browse, e.browse));
    if (e.kind === "memory") {
      actions.append(
        promptButton("Suggest for me", "Suggest something for me"),
        promptButton("Forget preferences", "Forget my preferences"),
      );
    }
    if (e.kind === "placed")
      actions.append(promptButton("Track order", "Track my order"));
    if (!e.shared && e.kind === "refuse" && cart.items.length)
      actions.append(promptButton("Clear cart", "Clear cart"));
    if (pinned) {
      anchor = sent;
      settle();
    }
  } catch (e) {
    output.textContent = e.message;
    if (talk.on) talk.speak(e.message);
  } finally {
    buffer.dispose();
    reply.classList.remove("generating", "streaming");
    busy = false;
    $("exploreTab").disabled = $("forYouTab").disabled = false;
    $("send").disabled = $("reset").disabled = false;
  }
}
$("composer").onsubmit = (e) => {
  e.preventDefault();
  send($("input").value);
};
$("input").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    send(e.target.value);
  }
};
$("input").oninput = (e) => {
  e.target.style.height = "auto";
  e.target.style.height = e.target.scrollHeight + "px";
};
$("reset").onclick = reset;
$("openCart").onclick = () =>
  $("side").classList.contains("open") ? closeSide() : openSide();
$("closeCart").onclick = closeSide;
$("side").onkeydown = (e) => {
  if (e.key === "Escape") closeSide();
};
$("clear").onclick = () => send("Clear cart", undefined, true);
document.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b || busy || !profile) return;
  if (b.dataset.pick)
    return send("Option " + b.dataset.pick, undefined, undefined, {
      setId: b.dataset.set,
      number: Number(b.dataset.pick),
    });
  if (b.dataset.prompt)
    send(
      b.dataset.prompt,
      undefined,
      b.closest("#side,#tracking,#orderBar") ? true : undefined,
    );
  if (b.dataset.profile !== undefined) preferences();
  if (b.dataset.step) {
    const d = cart.items.find((d) => d.id === b.dataset.id);
    const q = d.quantity + Number(b.dataset.step);
    send(
      q ? "Make it " + q + " for " + d.name : "Remove " + d.name,
      undefined,
      true,
    );
  }
});
function modal(title, html) {
  $("title").textContent = title;
  $("content").innerHTML = html;
  $("error").textContent = "";
  $("dialog").showModal();
}
$("close").onclick = () => $("dialog").close();
$("history").ariaLabel = "Orders";
$("history").onclick = async () => {
  try {
    const history = await api("orders");
    modal(
      "Your orders",
      history.length
        ? '<div class="order-history">' +
            history.map(orderHTML).join("") +
            "</div>"
        : "<p>Your placed orders will appear here.</p>",
    );
    icons();
  } catch (e) {
    notice(e.message);
  }
};
function submit(handler) {
  $("content").querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const form = e.currentTarget,
      button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      await handler(form);
      $("dialog").close();
    } catch (err) {
      $("error").textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };
}
function preferences() {
  modal(
    "Food preferences",
    "<p>Saving changes clears the current cart and chat.</p><form>" +
      profileFields(options, profile, escapeHTML) +
      '<button type="submit" class="primary">Save preferences</button></form>',
  );
  linkAllergies($("content").querySelector("form"));
  submit(async (f) => {
    await saveProfile(readProfile(f));
  });
}
async function saveProfile(next) {
  profile = await api("profile", next, "PUT");
  reset();
  showProfile();
  showWeather();
  showCart(await api("cart"));
}
$("account").onclick = () => {
  const joined = $("groupButton").classList.contains("joined");
  modal(
    signed ? "Account" : "Guest session",
    "<p>" +
      (signed
        ? "Signed in" + (profile.name ? " as " + escapeHTML(profile.name) : "")
        : "You’re browsing as a guest. Signing out ends this session, along with its cart and orders.") +
      "</p>" +
      (joined && !signed
        ? "<p>You will also lose access to this group. Leave or end the group first to clear your items.</p>"
        : "") +
      '<button class="primary" id="logout">Sign out</button>',
  );
  $("logout").onclick = async () => {
    try {
      await api("logout", {});
    } catch (e) {
      $("error").textContent = e.message;
      return;
    }
    sessionStorage.clear();
    location.reload();
  };
};
function showSpeech(on) {
  $("speech").ariaPressed = String(on);
  $("speech").innerHTML = icon(on ? "volume-2" : "volume-x");
  $("voiceSettings").hidden = !on;
  icons();
}
if (localStorage.voiceReplies === "true") showSpeech(true);
$("speech").onclick = () => {
  if (!speech.available)
    return notice("Speech playback is unavailable in this browser.");
  const on = $("speech").ariaPressed !== "true";
  localStorage.voiceReplies = on;
  showSpeech(on);
  // Speaking inside the click also unlocks later playback on iOS.
  speech.unlock();
  if (on) speech.say("Voice replies are on.");
  else speech.stop();
};
$("voiceSettings").onclick = () => {
  const current = speech.current();
  const option = (value, text, selected) =>
    '<option value="' +
    escapeHTML(value) +
    '" ' +
    (selected ? "selected" : "") +
    ">" +
    escapeHTML(text) +
    "</option>";
  const list = [
    ...(speech.own ? [{ voiceURI: OWN, name: "Genie’s own voice" }] : []),
    ...speech.voices(),
  ];
  modal(
    "Genie’s voice",
    '<form id="voiceForm"><label>Voice<select name="voice">' +
      (list.length
        ? list.map((v) => option(v.voiceURI, v.name, v.voiceURI === current))
        : [option("", "Browser default", true)]
      ).join("") +
      '</select></label><label>Speed<select name="rate">' +
      [
        [1, "Normal"],
        [1.2, "Fast"],
        [1.4, "Faster"],
        [1.6, "Fastest"],
      ]
        .map(([v, text]) => option(v, text, v === speech.rate()))
        .join("") +
      "</select></label><p>" +
      (speech.own
        ? "Genie’s own voice is made by Google Gemini. When it’s busy, Genie uses a voice on your device."
        : "Voices come from your browser. Edge usually has the most natural ones.") +
      '</p><button class="primary">Play sample</button></form>',
  );
  const form = $("voiceForm");
  const sample = () => {
    speech.choose(form.voice.value, form.rate.value);
    speech.say("One Masala Dosa for ₹272, arriving in 17 min.");
  };
  form.onchange = sample;
  form.onsubmit = (e) => {
    e.preventDefault();
    sample();
  };
};
try {
  options = await api("options");
  speech.enable(options.voice);
  sessionStorage.removeItem("token");
  const gate = createGate({
    api,
    options,
    h: escapeHTML,
    invited: /^#join=[\w-]{32}$/.test(location.hash),
  });
  signed = (await gate.open(await api("auth/session", {}))).signed;
  profile = await api("profile");
  showProfile();
  showPlates();
  switchView("chat");
  explore.load();
  showCart(await api("cart"));
  groups.init();
  sessionStorage.conversation = conversation;
  const {
    turns,
    group,
    trip: linked,
  } = await api(
    "chat/history?conversation=" + encodeURIComponent(conversation),
  );
  showScope(group);
  for (const turn of turns) {
    $("welcome").hidden = true;
    const sent = document.createElement("div"),
      reply = document.createElement("div");
    sent.className = "sent";
    sent.textContent = turn.user;
    reply.className = "reply";
    reply.innerHTML = '<div class="text"></div>';
    const output = reply.querySelector(".text");
    const parts = turn.cards
      ? [
          turn.cardIntro,
          turn.cards.lead ||
            turn.reply.slice(turn.cardIntro?.length ?? 0).trim(),
        ]
      : turn.reply.split("\n\n");
    if (parts.length === 2) {
      for (const [i, part] of parts.entries()) {
        const block = document.createElement("div");
        block.className = i ? "receipt" : "prose";
        block.textContent = part;
        output.append(block);
      }
    } else output.textContent = turn.reply;
    if (turn.cards)
      listPicks(output.lastElementChild, turn.cards, {
        money,
        h: escapeHTML,
      });
    $("messages").append(sent, reply);
  }
  trip = linked;
  showBar();
  setTable(turns.at(-1)?.cards ?? null);
  // Revealed only now, so a quick first message cannot land above the old ones.
  document.body.classList.remove("gated");
  icons();
  bottom();
  new ResizeObserver(settle).observe($("scroll"));
  $("exploreTab").disabled = $("forYouTab").disabled = false;
  showWeather();
  listen();
} catch (e) {
  if (profile) document.body.classList.remove("gated");
  notice(e.message);
}
