import { renderCards, timeline } from "./presentation.js";
import { groupUI } from "./groups.js";
import { createExplore, heatLabels } from "./explore.js";
import { proseBuffer } from "./stream.js";
import { dictation, speaker } from "./voice.js";
const $ = (id) => document.getElementById(id);
const escapeHTML = (value) =>
  String(value).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const money = (n) => "₹" + n.toLocaleString("en-IN");
const diets = {
  veg: "Vegetarian",
  jain: "Jain",
  eggetarian: "Eggetarian",
  nonveg: "Non-veg",
};
const label = (s) =>
  s.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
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
  stream,
  noticeTimer;
const speech = speaker(notice);
const mic = dictation({
  input: $("input"),
  button: $("mic"),
  composer: $("composer"),
  status: $("listening"),
  notice,
  // Stop talking first, or the microphone hears Genie.
  onStart: () => speech.stop(),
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
  chat: () => send("Show group cart"),
});
const guest = {
  city: "Bengaluru",
  diet: "veg",
  allergens: [],
  budget: 500,
  address: "City centre",
};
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
  $("account").querySelector("span").textContent = signed
    ? "Account"
    : "Sign in";
  $("account").ariaLabel = $("account").textContent;
  $("tags").innerHTML =
    '<span class="pill veg">' +
    diets[profile.diet] +
    "</span>" +
    '<span class="pill">' +
    (profile.max_spice === 0
      ? "No heat · 0/5"
      : "Spice ≤ " + (profile.max_spice ?? 5) + "/5") +
    "</span>" +
    profile.allergens
      .map((a) => '<span class="pill">No ' + label(a) + "</span>")
      .join("");
  $("budget").innerHTML =
    "Budget per order <strong>" + money(profile.budget) + "</strong>";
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
  $("mobileCount").textContent = $("count").textContent = count;
  $("clear").hidden = !count;
  $("cart").innerHTML = !count
    ? '<div class="empty"><img src="/bag.svg" alt=""><h3>Your cart is empty</h3><p>Ask Genie for a recommendation or pick a dish to get started.</p></div>'
    : "<h3>" +
      escapeHTML(c.restaurant.name) +
      '</h3><div class="subtle">' +
      c.eta_minutes +
      " min · " +
      escapeHTML(profile.address) +
      "</div>" +
      c.items
        .map(
          (d) =>
            '<div class="line"><strong>' +
            escapeHTML(d.name) +
            "</strong><p>" +
            label(d.veg_type) +
            " · Spice " +
            d.spice_level +
            "/5 · " +
            (d.allergens.length
              ? "Contains " + d.allergens.join(", ")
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
}
function orderHTML(o) {
  return (
    '<div class="line" data-order="' +
    escapeHTML(o.order_id) +
    '" data-status="' +
    escapeHTML(o.status) +
    '"><strong>' +
    escapeHTML(o.restaurant.name) +
    " · " +
    money(o.total) +
    "</strong><p>" +
    o.items
      .map(
        (d) =>
          (d.diner ? escapeHTML(d.diner) + " · " : "") +
          d.quantity +
          " × " +
          escapeHTML(d.name),
      )
      .join(", ") +
    "</p>" +
    label(o.status.toLowerCase()) +
    " · " +
    new Date(o.placed_at).toLocaleTimeString() +
    timeline(o.status) +
    "</div>"
  );
}
function showOrders(list) {
  const o = list[0],
    prev = orders[0];
  orders = list;
  const recent = orders.some((o) => !o.group_id && o.status !== "CANCELLED");
  $("usual").dataset.prompt = recent
    ? "My usual"
    : "What should I eat right now?";
  $("usual").innerHTML =
    icon(recent ? "history" : "sparkles") +
    (recent ? "My usual" : "Picks for now");
  icons();
  if (!o) {
    $("tracking").replaceChildren();
    return;
  }
  if ($("dialog").open && $("content").querySelector(".order-history")) {
    const rows = $("content").querySelector(".order-history");
    const existing = Array.from(rows.children);
    for (const order of list) {
      const element = existing.find(
        (node) => node.dataset.order === order.order_id,
      );
      if (element && element.dataset.status !== order.status)
        element.outerHTML = orderHTML(order);
    }
    icons();
  }
  if (prev?.order_id === o.order_id && prev.status === o.status) return;
  const status = label(o.status.toLowerCase());
  $("tracking").innerHTML =
    '<div class="track order-progress ' +
    (o.status === "CANCELLED" ? "cancelled" : "") +
    '"><div class="status-title"><strong>' +
    status +
    "</strong><span>Simulated delivery</span></div><p>" +
    escapeHTML(o.restaurant.name) +
    " · " +
    money(o.total) +
    "</p>" +
    timeline(o.status) +
    (["PLACED", "ACCEPTED"].includes(o.status)
      ? '<button class="action" data-prompt="Cancel my order">Cancel order</button>'
      : "") +
    "</div>";
  icons();
  if (prev?.order_id === o.order_id && prev.status !== o.status) {
    const update = document.createElement("div");
    update.className = "track";
    const scroll = $("scroll");
    const pinned =
      scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop < 140;
    update.textContent = o.restaurant.name + " · " + status;
    const prior = $("messages").lastElementChild;
    if (prior?.dataset.order === o.order_id) prior.remove();
    update.dataset.order = o.order_id;
    update.insertAdjacentHTML("beforeend", timeline(o.status));
    $("messages").append(update);
    icons();
    if (pinned) bottom();
  }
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
          if (changed && !$("explore").hidden) explore.load();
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
function bottom() {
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
      " · " +
      g.members.length +
      " joined</p>" +
      g.cart.items
        .map(
          (d) =>
            '<div class="row"><span>' +
            escapeHTML(d.diner) +
            " · " +
            d.quantity +
            " × " +
            escapeHTML(d.name) +
            '</span><span class="spacer"></span><b>' +
            money(d.price * d.quantity) +
            "</b></div>",
        )
        .join("") +
      '<button class="action">Open group · ' +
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
    ? "Ask Genie about your group…"
    : "Ask Genie for a meal…";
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
  explore.reset();
}
function closeSide() {
  $("side").classList.remove("open");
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
function switchView(browse) {
  closeSide();
  if (browse) mic.stop();
  $("chat").hidden = browse;
  $("explore").hidden = !browse;
  $("chatTab").ariaPressed = String(!browse);
  $("exploreTab").ariaPressed = String(browse);
  if (browse) explore.load();
}
$("chatTab").onclick = () => switchView(false);
$("exploreTab").onclick = () => {
  if (!busy) switchView(true);
};
async function send(text, exploreTarget, personal, pick) {
  if (busy || !text.trim() || !profile) return;
  const invite = text
    .trim()
    .match(/^(?:join\s+)?(https?:\/\/[^\s#]+)\/#join=([\w-]{32})$/i);
  const joining = invite && invite[1] === location.origin;
  if (joining) text = "Join group order";
  busy = true;
  mic.stop();
  speech.stop();
  switchView(false);
  $("exploreTab").disabled = true;
  $("send").disabled = $("reset").disabled = true;
  $("input").value = "";
  $("input").style.height = "auto";
  $("welcome").hidden = true;
  $("messages")
    .querySelectorAll("button")
    .forEach((b) => {
      if (b.dataset.pick) b.disabled = true;
      else b.remove();
    });
  const sent = document.createElement("div"),
    reply = document.createElement("div");
  sent.className = "sent";
  sent.textContent = /#join=/i.test(text) ? "Group invitation" : text;
  reply.className = "reply generating";
  reply.innerHTML =
    '<div class="bubble-head"><img src="/genie.svg" alt="">Genie</div><details><summary>Checking your preferences…</summary><div class="trace"></div></details><div class="text"></div><div class="row"></div>';
  const output = reply.querySelector(".text"),
    actions = reply.querySelector(".row"),
    summary = reply.querySelector("summary");
  $("messages").append(sent, reply);
  bottom();
  let count = 0;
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
        if (e.type === "tool") summary.textContent = label(e.name) + "…";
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
            "up to " + money(budget),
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
              ? "Understanding your request…"
              : "Writing with " + e.model + "…";
        }
        if (e.type === "fallback") {
          buffer.reset();
          reply.querySelector(".bubble-head").append(" · Menu only");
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
    if ($("speech").ariaPressed === "true") speech.say(e.text);
    await buffer.finish();
    const pinned = nearBottom();
    receipt.textContent = e.cards?.lead || receiptText || e.text;
    if (e.cards) {
      renderCards(receipt, e.cards, { money, h: escapeHTML });
      icons();
    }
    summary.textContent = count + " tool call" + (count === 1 ? "" : "s");
    reply.querySelector("details").hidden = !count;
    if (e.model) {
      const source = document.createElement("span");
      source.className = "model";
      source.textContent = e.model;
      reply.querySelector(".bubble-head").append(source);
    }
    showCart(e.cart);
    showScope(e.group);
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
    if (e.order)
      showOrders([
        e.order,
        ...orders.filter((o) => o.order_id !== e.order.order_id),
      ]);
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
    if (pinned) bottom();
  } catch (e) {
    output.textContent = e.message;
  } finally {
    buffer.dispose();
    reply.classList.remove("generating", "streaming");
    busy = false;
    $("exploreTab").disabled = false;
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
$("openCart").onclick = () => $("side").classList.add("open");
$("closeCart").onclick = closeSide;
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
      b.closest("#side,#tracking") ? true : undefined,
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
function fields() {
  const opts = (entries, selected) =>
    entries
      .map(
        ([k, v]) =>
          '<option value="' +
          k +
          '" ' +
          (selected === k ? "selected" : "") +
          ">" +
          v +
          "</option>",
      )
      .join("");
  return (
    '<label>City<select name="city">' +
    opts(
      options.cities.map((c) => [c, c]),
      profile.city,
    ) +
    "</select></label>" +
    '<label>Delivery address · use a demo address<input maxlength="240" name="address" value="' +
    escapeHTML(profile.address) +
    '" required></label>' +
    '<div class="row"><label>Diet<select name="diet">' +
    opts(Object.entries(diets), profile.diet) +
    '</select></label><label>Budget (₹)<input type="number" name="budget" min="1" max="100000" required value="' +
    profile.budget +
    '"></label></div>' +
    '<label>Spice tolerance · maximum<select name="max_spice">' +
    opts(
      heatLabels.map((v, i) => [i, i + "/5 · " + v]),
      profile.max_spice ?? 5,
    ) +
    "</select></label>" +
    "<fieldset><legend>Allergens to avoid</legend>" +
    options.allergens
      .map(
        (a) =>
          '<label><input type="checkbox" name="allergens" value="' +
          a +
          '" ' +
          (profile.allergens.includes(a) ? "checked" : "") +
          ">" +
          label(a) +
          "</label>",
      )
      .join("") +
    "</fieldset>" +
    '<details><summary>Delivery coordinates (optional)</summary><p>Without coordinates, ETA uses the city centre.</p><div class="row">' +
    ["lat", "lng"]
      .map(
        (k) =>
          "<label>" +
          k +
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
function read(form) {
  const d = new FormData(form);
  const p = {
    address: d.get("address"),
    city: d.get("city"),
    diet: d.get("diet"),
    budget: Number(d.get("budget")),
    max_spice: Number(d.get("max_spice")),
    allergens: d.getAll("allergens"),
  };
  if (d.get("lat") || d.get("lng")) {
    if (!d.get("lat") || !d.get("lng")) throw Error("Enter both coordinates.");
    p.lat = Number(d.get("lat"));
    p.lng = Number(d.get("lng"));
  }
  return p;
}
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
      fields() +
      '<button type="submit" class="primary">Save preferences</button></form>',
  );
  submit(async (f) => {
    profile = await api("profile", read(f), "PUT");
    reset();
    showProfile();
    showCart(await api("cart"));
  });
}
let googleScript;
async function googleButton(node) {
  try {
    googleScript ??= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.onload = resolve;
      script.onerror = () => {
        googleScript = undefined;
        reject(Error("Google sign-in is unavailable."));
      };
      document.head.append(script);
    });
    const [, { nonce, clientId }] = await Promise.all([
      googleScript,
      api("auth/google/challenge", {}),
    ]);
    if (!node.isConnected) return;
    google.accounts.id.initialize({
      client_id: clientId,
      nonce,
      auto_select: false,
      callback: async ({ credential }) => {
        try {
          if (!node.isConnected || !$("dialog").open) return;
          await api("auth/google", { credential });
          sessionStorage.clear();
          location.reload();
        } catch (e) {
          $("error").textContent = e.message;
        }
      },
    });
    google.accounts.id.renderButton(node, {
      type: "standard",
      size: "large",
      theme: "outline",
      text: "continue_with",
      shape: "pill",
    });
  } catch (e) {
    node.textContent = e.message;
  }
}
function auth(signup = false) {
  modal(
    signup ? "Create an account" : "Sign in",
    ($("groupButton").classList.contains("joined")
      ? "<p>Signing in ends your guest session. You will lose access to this group. Leave or end the group first to clear your items.</p>"
      : "<p>Accounts keep demo orders separate. Your guest cart stays with the guest session.</p>") +
      '<form><label>Email<input name="email" type="email" required autocomplete="email"></label><label>Password<input type="password" name="password" minlength="10" maxlength="128" required placeholder="10 or more characters" autocomplete="' +
      (signup ? "new" : "current") +
      '-password"></label>' +
      (signup ? fields() : "") +
      '<button type="submit" class="primary">' +
      (signup ? "Create account" : "Sign in") +
      '</button><button type="button" class="link" id="switch">' +
      (signup ? "Back to sign in" : "Create account") +
      "</button></form>",
  );
  if (options.google) {
    const googleSlot = document.createElement("div");
    googleSlot.className = "google-slot";
    $("content").prepend(googleSlot);
    googleButton(googleSlot);
  }
  $("switch").onclick = () => auth(!signup);
  submit(async (f) => {
    const credentials = Object.fromEntries(new FormData(f));
    await api("auth/" + (signup ? "signup" : "login"), {
      email: credentials.email,
      password: credentials.password,
      profile: signup ? read(f) : undefined,
    });
    sessionStorage.clear();
    location.reload();
  });
}
$("account").onclick = () => {
  if (!signed) return auth();
  modal(
    "Account",
    "<p>Signed in · " +
      profile.city +
      '</p><button class="primary" id="logout">Sign out</button>',
  );
  $("logout").onclick = async () => {
    await api("logout", {});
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
if (speech.available && localStorage.voiceReplies === "true") showSpeech(true);
$("speech").onclick = () => {
  if (!speech.available)
    return notice("Speech playback is unavailable in this browser.");
  const on = $("speech").ariaPressed !== "true";
  localStorage.voiceReplies = on;
  showSpeech(on);
  // Speaking inside the click also unlocks later playback on iOS.
  if (on) speech.say("Voice replies are on.");
  else speech.stop();
};
$("voiceSettings").onclick = () => {
  const current = speech.voice()?.voiceURI;
  const option = (value, text, selected) =>
    '<option value="' +
    escapeHTML(value) +
    '" ' +
    (selected ? "selected" : "") +
    ">" +
    escapeHTML(text) +
    "</option>";
  const list = speech.voices();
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
      '</select></label><p>Voices come from your browser. Edge usually has the most natural ones.</p><button class="primary">Play sample</button></form>',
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
  sessionStorage.removeItem("token");
  signed = (await api("auth/session", guest)).signed;
  profile = await api("profile");
  showProfile();
  showCart(await api("cart"));
  groups.init();
  sessionStorage.conversation = conversation;
  const { turns, group } = await api(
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
    reply.innerHTML =
      '<div class="bubble-head"><img src="/genie.svg" alt="">Genie</div><div class="text"></div>';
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
      renderCards(output.lastElementChild, turn.cards, {
        money,
        h: escapeHTML,
        active: turn === turns.at(-1),
      });
    $("messages").append(sent, reply);
  }
  icons();
  bottom();
  new ResizeObserver(() => bottom()).observe($("scroll"));
  $("exploreTab").disabled = false;
  listen();
} catch (e) {
  notice(e.message);
}
