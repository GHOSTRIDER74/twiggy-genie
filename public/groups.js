import { timeline } from "./presentation.js";
import { art } from "./explore.js";
export function groupUI({
  api,
  icons,
  icon,
  money,
  h,
  profile,
  diets,
  preferences,
  switchCity,
  chat,
}) {
  const $ = (id) => document.getElementById(id);
  const dialog = $("groupDialog"),
    root = $("groupBody"),
    launcher = $("groupButton");
  let pending;
  let group,
    link,
    linkRoom,
    approval,
    busy = false,
    dirty = false,
    search = "",
    confirmAction;
  const message = (text = "") => {
    $("groupMessage").textContent = text;
    $("groupMessage").hidden = !text;
  };
  function header(marker) {
    launcher.classList.toggle("joined", !!marker);
    launcher.querySelector("span").textContent = marker
      ? "My group"
      : "Group order";
    launcher.title = marker ? "Open group order" : "Group order";
  }
  function close() {
    approval = null;
    confirmAction = null;
    dialog.close();
  }
  $("closeGroup").onclick = close;
  dialog.oncancel = () => {
    approval = null;
    confirmAction = null;
  };
  const launch = (title, html, wide = false) => {
    $("groupHeading").textContent = title;
    dialog.classList.toggle("wide", wide);
    root.innerHTML = html;
    icons();
    if (!dialog.open) dialog.showModal();
  };
  function tags() {
    const p = profile();
    return `<div class="g-tags">${[p.city, diets[p.diet], p.max_spice == null ? "Any spice level" : "Spice ≤ " + p.max_spice + "/5", p.budget == null ? "No budget limit" : money(p.budget), ...p.allergens.map((a) => "No " + a.replaceAll("_", " "))].map((x) => `<span>${h(x)}</span>`).join("")}</div>`;
  }
  async function setup() {
    const joining = !!pending;
    const venue = joining
      ? (await api("groups/invite", { invite: pending })).restaurant
      : null;
    const choices = joining
      ? []
      : (await api("commerce/search_restaurants", { include_dishes: true }))
          .restaurants;
    const mismatch = joining && venue.city !== profile().city;
    launch(
      joining ? "Join a group order" : "Start a group order",
      `
  <div class="g-intro">${joining ? art(venue) : `<div class="g-symbol">${icon("utensils")}</div>`}
   <h3>${joining ? h(venue.name) : "One order for the whole table"}</h3>
   <p>${joining ? h(venue.cuisine) + " in " + h(venue.city) + ". The host will review and place the order." : "Choose a restaurant, then share a link with up to nine friends. Your personal cart stays separate."}</p>
  </div>
  <form id="groupSetup">
  ${
    joining
      ? ""
      : `<label>Restaurant in ${h(profile().city)}<input type="search" id="venueSearch" placeholder="Search restaurants, cuisines or dishes" autocomplete="off" aria-controls="groupVenue"></label>
  <div id="venueCount" role="status"></div>
  <select id="groupVenue" size="3" required aria-label="Choose a restaurant"></select>`
  }
  <label>Your display name<input id="groupName" required maxlength="24" placeholder="First name or nickname" autocomplete="off" value="${h((profile().name ?? "").split(" ")[0].slice(0, 24) || (joining ? "" : "Host"))}"></label>
  <div><div class="row"><strong>Your food preferences</strong><span class="spacer"></span><button type="button" data-g="profile">Edit</button></div>${tags()}</div>
  ${mismatch ? `<div class="g-switch"><p>This order is in ${h(venue.city)} and you’re set to ${h(profile().city)}. Switching clears your own cart and chat.</p><button type="button" class="action" data-g="city" data-city="${h(venue.city)}">Switch to ${h(venue.city)}</button></div>` : ""}
  <p>${!joining && !choices.length ? "No eligible restaurants. Check your preferences. " : ""}Everyone sees names, items and the group budget. Set preferences before joining. They lock while ordering. We exclude listed allergens for the whole group. The host’s diet and spice limits apply to every dish. Their budget covers the full order. Cross-contact is unverified.</p>
  <button class="primary" type="submit" ${mismatch || (!joining && !choices.length) ? "disabled" : ""}>${joining ? "Join order" : "Create & invite"}</button>
  ${joining ? '<button type="button" data-g="dismiss">Decline invite</button>' : ""}</form>`,
    );
    if (!joining) {
      const search = $("venueSearch"),
        select = $("groupVenue");
      function filter() {
        const words = search.value.toLowerCase().trim().split(/\s+/);
        const visible = choices.filter((r) => {
          const haystack = [
            r.name,
            r.cuisine,
            ...r.matching_dishes.map((d) => d.name),
          ]
            .join(" ")
            .toLowerCase();
          return words.every((w) => haystack.includes(w));
        });
        const previous = select.value;
        select.replaceChildren(
          ...visible.map(
            (r) =>
              new Option(r.name + ", " + r.cuisine + ", ★ " + r.rating, r.id),
          ),
        );
        // Something is always chosen, so Create never stops on an empty list.
        select.value = previous;
        if (select.selectedIndex < 0 && visible.length)
          select.value = visible[0].id;
        select.hidden = !visible.length;
        select.classList.toggle("single", visible.length === 1);
        $("venueCount").textContent = visible.length
          ? visible.length === 1
            ? "1 matching restaurant selected"
            : visible.length + " restaurants. The highlighted one is selected"
          : "No results. Try a different name, cuisine or dish.";
        $("groupSetup").querySelector("[type=submit]").disabled =
          !visible.length;
      }
      search.oninput = filter;
      search.onkeydown = (e) => {
        if (["Enter", "ArrowDown"].includes(e.key)) {
          e.preventDefault();
          if (select.options.length) {
            if (select.selectedIndex < 0) select.selectedIndex = 0;
            select.focus();
          }
        }
      };
      filter();
    }
  }
  function stepper(d, quantity) {
    return `<div class="qty"><button data-g="edit" data-id="${d.id}" data-q="${quantity - 1}" aria-label="Remove one ${h(d.name)}">−</button>${quantity}<button data-g="edit" data-id="${d.id}" data-q="${quantity + 1}" aria-label="Add one ${h(d.name)}">+</button></div>`;
  }
  function menuItems() {
    const mine = group.cart.items.filter((d) => d.seat === group.seat);
    const left = Math.min(
      (group.cart.budget ?? Infinity) - group.cart.total,
      (profile().budget ?? Infinity) -
        mine.reduce((n, d) => n + d.price * d.quantity, 0),
    );
    const list = group.menu.filter((d) =>
      d.name.toLowerCase().includes(search.toLowerCase()),
    );
    $("gListings").innerHTML =
      list
        .map((d) => {
          const count = mine.find((x) => x.id === d.id)?.quantity;
          return `<article class="g-food"><div><strong>${h(d.name)}</strong>
    <p>${d.veg_type === "veg" ? "Veg" : d.veg_type === "egg" ? "Egg" : "Non-veg"}, spice ${d.spice_level}/5, ${d.eta_minutes} min</p>
    <p>${d.allergens.length ? "Contains " + h(d.allergens.join(", ").replaceAll("_", " ")) : "No listed allergens"}</p></div>
    <div class="g-price">${money(d.price)}${count ? stepper(d, count) : `<button data-g="edit" data-id="${d.id}" data-q="1" ${d.price > left ? "disabled" : ""}>${d.price > left ? "Over limit" : "+ Add"}</button>`}</div></article>`;
        })
        .join("") ||
      `<p class="g-empty">${search ? "No matching dishes." : "No dishes meet these combined restrictions. The host can start a new group at another restaurant."}</p>`;
  }
  function render() {
    const g = group,
      open = g.status === "OPEN",
      r = g.restaurant,
      c = g.cart;
    const pos = $("gMenu")?.scrollTop ?? 0,
      cartPos = $("gCart")?.scrollTop ?? 0;
    const active = document.activeElement;
    const lines = c.items
      .map(
        (d) => `<div class="g-line">
    <div class="row"><strong>${d.quantity} × ${h(d.name)}</strong><span class="spacer"></span><b>${money(d.price * d.quantity)}</b></div>
    <div class="row"><span>${h(d.diner)}${d.seat === g.seat ? " (you)" : ""}</span><span class="spacer"></span>${open && !approval && d.seat === g.seat ? stepper(d, d.quantity) : ""}</div>
   </div>`,
      )
      .join("");
    const members = g.members
      .map(
        (m) =>
          `<div class="g-member"><span>${h(m.label[0].toUpperCase())}</span>${h(m.label)}${m.seat === g.seat ? " (you)" : ""}${m.seat === 1 ? " · Host" : ""}${g.host && open && m.seat !== 1 && !approval ? `<button data-g="remove" data-seat="${m.seat}" aria-label="Remove ${h(m.label)}">${icon("x")}</button>` : ""}</div>`,
      )
      .join("");
    const invitation =
      g.host && open && !approval
        ? `<div class="g-invite">
    ${link ? `<div class="row"><input readonly aria-label="Group invite link" value="${h(link)}" id="inviteLink"><button data-g="copy">${icon("copy")}Copy link</button></div>` : ""}
    <button data-g="rotate">${icon("link")}${link ? "Replace invite link" : "Generate a new invite link"}</button></div>`
        : "";
    const end = !open ? "Done" : g.host ? "End group" : "Leave group";
    launch(
      open
        ? "Group order"
        : "Group order " + g.status.toLowerCase().replaceAll("_", " "),
      `
  <div class="g-banner">${art(r)}<div><h3>${h(r.name)}</h3><p>${h(r.cuisine)}, ${h(r.city)}, ★ ${r.rating}</p>
  <div class="g-live">${open ? `Live, ${g.members.length} of 10 joined, ends ${new Date(g.expires).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : g.status.replaceAll("_", " ")}</div></div>
  ${open ? `<button data-g="jump" class="action">Cart ${money(c.total)}</button>` : ""}</div>
  <div class="g-members">${members}<button class="action g-genie" data-g="chat">${icon("sparkles")}Chat with Genie</button></div>
  <div class="g-columns"><section id="gMenu">
  ${
    open
      ? `<div class="row"><h3>Your menu</h3><span class="spacer"></span><span class="g-muted">${g.menu.length} dishes</span></div>${tags()}
   <p>Filtered for you, the host and everyone’s listed allergens. Cross-contact is unverified.</p>
   <input type="search" id="groupSearch" aria-label="Search group menu" placeholder="Search this menu" value="${h(search)}">
   <div id="gListings"></div>`
      : `<div class="g-intro">${icon("receipt-text")}<h3>${g.status === "CANCELLED" ? "Order cancelled" : "Order submitted"}</h3><p>${g.host ? "Your order is in Orders." : "The host manages this order."} Status updates appear here.</p>${timeline(g.status)}</div>`
  }
  </section>
  <section id="gCart"><div class="row"><h3>${approval ? "Review order" : "Shared cart"}</h3><span class="spacer"></span><span class="g-role">${g.host ? "Host" : "Guest"}</span></div>
  ${invitation}
  ${lines || '<p class="g-empty">Add a dish to get started. Everyone’s picks will appear here.</p>'}
  <div class="row g-total">Total<span class="spacer"></span><strong>${money(c.total)}</strong></div>
  ${open ? `<p>${[c.budget == null ? "No budget limit" : money(c.budget - c.total) + " left of " + money(c.budget), c.total && c.eta_minutes + " min"].filter(Boolean).join(", ")}</p>` : ""}
  ${open && g.host ? (approval ? `<div class="g-review"><strong>Deliver to ${h(approval.address)}</strong><p>${approval.second ? "Above ₹2,000. Please confirm the total a second time." : "Check each diner’s items. Any group edit cancels this review."}</p><button class="primary" data-g="place">${approval.second ? "Confirm again" : "Yes, place order"} · ${money(c.total)}</button><button data-g="back">Back to cart</button></div>` : `<button class="primary" data-g="review" ${c.total ? "" : "disabled"}>Review group order</button>`) : open ? "<p>Only the host can review and place this order.</p>" : ""}
  ${!approval ? `<button class="g-exit" data-g="leave">${end}</button>` : ""}
  </section></div>`,
      true,
    );
    if (open) {
      menuItems();
      $("groupSearch").oninput = (e) => {
        search = e.target.value;
        menuItems();
      };
      if (active?.id === "groupSearch")
        $("groupSearch").focus({ preventScroll: true });
    }
    $("gMenu").scrollTop = pos;
    $("gCart").scrollTop = cartPos;
    if (approval) $("gCart").scrollIntoView({ block: "nearest" });
  }
  async function refresh() {
    const previous = group;
    const result = await api("groups/current");
    group = result.group;
    header(group);
    if (!group) {
      approval = null;
      link = null;
      if (previous && dialog.open && !pending) {
        launch(
          "Group unavailable",
          '<div class="g-intro"><p>This group has ended, expired or you are no longer a member. Your personal cart is unchanged.</p><button class="primary" data-g="dismiss">Done</button></div>',
        );
        return;
      }
      if (dialog.open) await setup();
      return;
    }
    pending = null;
    if (linkRoom !== group.id) link = null;
    if (previous?.id !== group.id) {
      search = "";
      approval = null;
    }
    if (approval && approval.revision !== group.revision) {
      approval = null;
      message(
        "The group changed. Review the updated cart before placing your order.",
      );
    }
    if (confirmAction && previous?.revision !== group.revision) {
      confirmAction = null;
      message("The group changed. Check the latest items before continuing.");
    }
    if (dialog.open) render();
  }
  async function run(fn) {
    if (busy) return;
    busy = true;
    dialog.setAttribute("aria-busy", "true");
    try {
      await fn();
    } catch (err) {
      approval = null;
      if (err.code === "INVITE") pending = null;
      if (group) await refresh().catch(() => {});
      if (dialog.open && root.querySelector(".g-empty[role=status]"))
        launch(
          "Group order",
          '<div class="g-intro"><p>Group orders didn’t load.</p><button class="primary" data-g="retry">Try again</button></div>',
        );
      message(err.message);
    } finally {
      busy = false;
      dialog.removeAttribute("aria-busy");
      if (dirty) {
        dirty = false;
        // An invitation can arrive while another request is finishing.
        if (pending && !dialog.open) open();
        else void run(refresh);
      }
    }
  }
  function open() {
    approval = null;
    confirmAction = null;
    message();
    $("groupHeading").textContent = "Group order";
    root.innerHTML = '<p class="g-empty" role="status">Opening…</p>';
    dialog.classList.remove("wide");
    if (!dialog.open) dialog.showModal();
    void run(refresh);
  }
  launcher.onclick = open;
  root.onsubmit = (e) => {
    e.preventDefault();
    const label = $("groupName").value.trim();
    void run(async () => {
      message();
      const out = pending
        ? await api("groups/join", { label, invite: pending })
        : await api("groups/create", {
            label,
            restaurant_id: $("groupVenue").value,
          });
      linkRoom = out.group_id;
      link = out.invite ? location.origin + "/#join=" + out.invite : null;
      pending = null;
      await refresh();
    });
  };
  function confirmStep(action, prompt) {
    confirmAction = action;
    $("groupMessage").hidden = false;
    $("groupMessage").textContent = prompt;
    $("groupMessage").insertAdjacentHTML(
      "beforeend",
      '<div class="row"><button class="action" id="confirmGroup">Continue</button><button id="keepGroup">Cancel</button></div>',
    );
    $("keepGroup").onclick = () => {
      confirmAction = null;
      message();
    };
    $("confirmGroup").onclick = () => {
      if (confirmAction !== action) return;
      confirmAction = null;
      message();
      void run(action);
    };
    dialog.scrollTop = 0;
  }
  root.onclick = (e) => {
    const button = e.target.closest("[data-g]");
    if (!button || busy) return;
    const { g: action, id, seat, q } = button.dataset;
    message();
    confirmAction = null;
    if (action === "dismiss") {
      pending = null;
      close();
      return;
    }
    if (action === "retry") return open();
    if (action === "profile") {
      close();
      $("dialog").addEventListener("close", open, { once: true });
      preferences();
      return;
    }
    if (action === "city") {
      void run(async () => {
        await switchCity(button.dataset.city);
        await setup();
      });
      return;
    }
    if (action === "chat") {
      close();
      chat();
      return;
    }
    if (action === "jump") return $("gCart").scrollIntoView();
    if (action === "back") {
      approval = null;
      render();
      return;
    }
    if (action === "copy") {
      $("inviteLink").select();
      if (!navigator.clipboard)
        return message("Copy the selected link to invite friends.");
      navigator.clipboard
        .writeText(link)
        .then(() => message("Link copied. Share it only with your group."))
        .catch(() => message("Copy the selected link to invite friends."));
      return;
    }
    const params = { group_id: group.id, expected_revision: group.revision };
    const manage = async () => {
      const result = await api("groups/" + action, {
        ...params,
        ...(seat ? { seat: Number(seat) } : {}),
      });
      if (action === "leave") {
        link = null;
        group = null;
        header(null);
        close();
        return;
      }
      linkRoom = params.group_id;
      link = location.origin + "/#join=" + result.invite;
      await refresh();
      message("The previous invite link no longer works.");
    };
    if (action === "leave" && group.status !== "OPEN") return void run(manage);
    if (["rotate", "remove", "leave"].includes(action))
      return confirmStep(
        manage,
        action === "rotate"
          ? "Replace the link? Previous invitations will stop working."
          : action === "remove"
            ? "Remove this guest and their items? The invite link will change."
            : group.host
              ? "End the group and discard its cart for everyone?"
              : "Leave and remove your items?",
      );
    void run(async () => {
      if (action === "edit") {
        await api("commerce/add_to_cart", {
          ...params,
          dish_id: id,
          mode: "set",
          quantity: Number(q),
        });
      } else if (action === "review") {
        approval = await api("commerce/preview_order", params);
      } else if (action === "place" && approval) {
        try {
          await api("commerce/place_order", {
            group_id: group.id,
            confirmation_id: approval.confirmation_id,
            confirm_high_value: !!approval.second,
          });
          approval = null;
          link = null;
        } catch (err) {
          if (err.code !== "CONFIRM_AGAIN") throw err;
          approval.second = true;
        }
      }
      await refresh();
      if (approval)
        $("gCart")
          .querySelector("[data-g=place]")
          .scrollIntoView({ block: "nearest" });
    });
  };
  return {
    open,
    join(token) {
      pending = token;
      open();
    },
    rememberInvite({ id, token }) {
      linkRoom = id;
      link = location.origin + "/#join=" + token;
    },
    async copyInvite(id) {
      if (!link || id !== linkRoom) return open();
      try {
        await navigator.clipboard.writeText(link);
        return true;
      } catch {
        open();
      }
    },
    hasLink(id) {
      return !!link && id === linkRoom;
    },
    init() {
      launcher.disabled = false;
      // The invitation stays in the address until the visitor has signed in.
      const accept = () => {
        const invite = /^#join=([\w-]{32})$/.exec(location.hash)?.[1];
        if (!invite) return;
        history.replaceState(null, "", location.pathname + location.search);
        pending = invite;
        if (busy) dirty = true;
        else open();
      };
      window.addEventListener("hashchange", accept);
      accept();
    },
    update(marker) {
      header(marker);
      if (!dialog.open) return;
      if (
        marker?.id === group?.id &&
        marker?.revision === group?.revision &&
        marker?.status === group?.status
      )
        return;
      if (busy) {
        dirty = true;
        return;
      }
      void run(refresh);
    },
  };
}
