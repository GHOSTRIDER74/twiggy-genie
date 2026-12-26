import { currentRoom, groupInfo, nickname } from "./groups.js";
import { Problem } from "./catalog.js";
import { mealRequest } from "./meals.js";
import { parse } from "./intent.js";
import { unwrapped } from "./commands.js";
import { boundary } from "./dialogue.js";
import { agreed, plainly } from "./phrases.js";
import { chatConflict } from "./explore.js";

const reply = (text, extra = {}) => ({ kind: "group", text, ...extra });
const refuse = (text) => reply(text, { kind: "refuse" });
const ask = (text, prompts = []) => reply(text, { kind: "clarify", prompts });
const norm = (s) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ");
const choice = (s) =>
  /^(?:option )?([1-5])$/.exec(s)?.[1] ??
  { first: 1, second: 2, third: 3, fourth: 4, fifth: 5 }[
    s.replace(/^the | one$/g, "")
  ];
const start =
  /^(?:(?:please |can (?:you|we) |i (?:want|would like) to |let['’]?s )*(?:start|create|set up|organize|open|manage|resume|show|view|check|review|track|end|leave|cancel|join|checkout|check out|place|switch to)?\s*(?:me )?(?:a |an |the |our |my |new )*(?:group (?:order|cart)|shared (?:order|cart)|group)|order together|order (?:food )?with (?:my )?friends|order (?:food )?for (?:a |the )?group)(?: please)?$/;
const withVenue =
  /^(?:(?:please |can (?:you|we) |i want to |let['’]?s )*(?:start|create|set up|open|organize)?\s*(?:a |the |my |new )*(?:group order|shared cart|group|order together)) (?:at|from|for|with) (.+)$/i;
const explicit =
  /\b(?:group (?:order|cart|menu|members|invite|status)|shared cart|invite (?:friends|link))\b/;
const exit =
  /^(?:switch (?:back )?to |back to |use |show )?(?:my )?(?:personal|solo)(?: (?:cart|mode|order|chat))?$/;
const approve =
  /^(?:yes|yes please|yes,? (?:place (?:it|the (?:group )?order)|confirm again)|haan|haan ji)$/;
const placeIt = (text, pending) =>
  pending?.action === "place" &&
  !text.includes("?") &&
  !!agreed(plainly(text.replace(/\bgroup order\b/gi, "order")));
const known =
  /^(?:(?:checkout|check out|review|preview|place|confirm|show|view|open|track|check|cancel|leave|end|close|disband)(?: (?:the |our |my |this )?(?:shared |group )?(?:order|cart|group|menu|members|status|group order|group cart))?|clear my items)$/;
const stop =
  /^(?:no|nope|stop|never mind|cancel|not now|don't order|don’t order|nahi)$/;
const pick = (list, raw) => list?.[Number(choice(raw)) - 1];
const show = (list, format) =>
  list.map((d, i) => i + 1 + ". " + format(d)).join("\n");
const lines = (c) =>
  c.items
    .map(
      (d) =>
        d.diner +
        " · " +
        d.quantity +
        " × " +
        d.name +
        " · ₹" +
        d.price * d.quantity,
    )
    .join("\n");
function summary(c) {
  return c.items.length
    ? lines(c) +
        "\nTotal ₹" +
        c.total +
        (c.budget == null ? "" : " of ₹" + c.budget) +
        " · " +
        c.eta_minutes +
        " min."
    : "The shared cart is empty." +
        (c.budget == null ? "" : " Budget ₹" + c.budget + ".");
}
function review(p, second = false) {
  return reply(
    "Group order · " +
      p.restaurant.name +
      "\n" +
      summary(p) +
      "\nDeliver to " +
      p.address +
      ". " +
      (second
        ? "Above ₹2,000. Say “yes” a second time to confirm."
        : "Say “yes” to place this group order or “no” to pause."),
    { kind: second ? "challenge" : "preview" },
  );
}
function inviteResult(room, token, text) {
  return reply(text + " Copy the private link to invite friends.", {
    groupInvite: { id: room, token },
    prompts: ["Show menu", "Show group cart"],
  });
}

// Setup is deliberately read-only until the host confirms the venue and public label.
async function setup(ctx, s, text) {
  const raw = norm(text);
  if (stop.test(raw)) {
    delete ctx.state.shared;
    return reply("Group setup cancelled. Your personal cart is unchanged.");
  }
  if (
    /^(?:yes|yes please|haan|haan ji)$/.test(raw) ||
    (raw === "create group" && s.label)
  ) {
    if (!s.venue || !s.label)
      return ask(
        "Nothing to confirm yet. Choose a restaurant and a display name first.",
      );
    const out = ctx.manage("create", {
      label: s.label,
      restaurant_id: s.venue.id,
    });
    ctx.state.shared = {
      id: out.group_id,
      name: s.venue.name,
      filters: s.filters,
    };
    return inviteResult(
      out.group_id,
      out.invite,
      "You’re hosting at " +
        s.venue.name +
        ". Your personal cart stays separate.",
    );
  }
  if (
    s.venue &&
    !withVenue.test(raw) &&
    !/^(?:change restaurant|start over)$/.test(raw)
  ) {
    delete s.label;
    const label = text
      .trim()
      .replace(/^(?:call me|my name is|i am|i['’]m|name is|as) /i, "");
    if (
      !nickname.safeParse(label).success ||
      /^(?:confirm|place|order|checkout|yes|add|remove|clear|create|show|cancel|review|ignore|end|invite|delete)\b/.test(
        norm(label),
      )
    )
      return ask(
        "What display name should your friends see? Use up to 24 characters.",
      );
    s.label = label;
    return ask(
      "Create a group at " +
        s.venue.name +
        " as " +
        label +
        "? Up to 10 diners for two hours. Everyone sees names, items and " +
        (ctx.profile.budget === Infinity
          ? "the total"
          : "the ₹" + ctx.profile.budget + " group budget") +
        ". Your profile locks until you leave or check out. Say “create group” to invite friends.",
      ["Create group", "Not now", "Change restaurant"],
    );
  }
  delete s.label;
  delete s.venue;
  let specified = withVenue.exec(text.trim().replace(/[.!?]+$/, ""))?.[1];
  const partySize = /^(\d{1,3})(?: (?:people|diners|friends))?$/i.exec(
    specified,
  );
  if (partySize && (Number(partySize[1]) > 10 || Number(partySize[1]) < 1))
    return ask(
      "Groups fit up to ten people including the host. Choose a smaller group or start separate orders.",
      ["Change restaurant", "Not now"],
    );
  if (
    partySize ||
    /^(?:my |some )?(?:friends|family|colleagues)$/i.test(specified)
  )
    specified = "";
  const [query, label] = (
    specified ??
    (start.test(raw) ||
    /^(?:change restaurant|start over|show more|more)$/.test(raw)
      ? ""
      : text)
  ).split(/\s+as\s+/i);
  const chosen = pick(s.venues, raw);
  let q =
    chosen?.name ??
    query
      .replace(
        /^(?:search(?: for)?|find|show(?: me)?|from|at|choose|select) /i,
        "",
      )
      .trim();
  if (/^(more|show more)$/.test(raw)) q = s.query ?? "";
  const { restaurants } = await ctx.call("search_restaurants", {
    query: q.slice(0, 100),
  });
  const exact = restaurants.find(
    (r) => norm(r.name) === norm(q) || r.id === chosen?.id,
  );
  if (exact || restaurants.length === 1) {
    const r = exact ?? restaurants[0];
    s.venue = { id: r.id, name: r.name };
    if (label) return setup(ctx, s, label);
    return ask(
      "Let’s order from " + r.name + ". What display name should friends see?",
      ["Change restaurant"],
    );
  }
  const offset = /^(more|show more)$/.test(raw) ? (s.next ?? 0) : 0;
  s.venues = restaurants
    .slice(offset, offset + 5)
    .map(({ id, name }) => ({ id, name }));
  s.next = offset + 5 < restaurants.length ? offset + 5 : 0;
  s.query = q;
  if (!restaurants.length)
    return ask(
      "No eligible open restaurant matches in " +
        ctx.profile.city +
        ". Try another restaurant, cuisine or dish.",
      ["Change restaurant", "Not now"],
    );
  return reply(
    "Which restaurant in " +
      ctx.profile.city +
      " should host your group? Search by name, cuisine or dish.\n" +
      show(
        restaurants.slice(offset, offset + 5),
        (r) => r.name + " · " + r.cuisine + " · ★ " + r.rating,
      ),
    {
      kind: "options",
      options: s.venues.map((r) => r.name),
      prompts: s.next ? ["Show more"] : [],
    },
  );
}

async function active(ctx, s, g, raw, text) {
  const { call, db, uid, manage } = ctx;
  const info = groupInfo(db, uid, g);
  const { host, restaurant: r, seat } = info;
  const pending = s.pending,
    options = s.options;
  delete s.pending;
  delete s.options;
  const scope = { group_id: g.id };
  const editScope = { ...scope, expected_revision: g.revision };
  const hostOnly = () =>
    refuse(
      "Only the host can do that. You can edit your own items and see the shared cart.",
    );
  const changed = () =>
    refuse(
      "The group changed or the review expired. Review the latest group cart again.",
    );
  if (stop.test(raw))
    return reply("Paused. No group action was taken.", {
      prompts: ["Show group cart"],
    });
  // Same rule as a personal order: a clear go-ahead counts in any wording, and a
  // question never does.
  if (pending && approve.test(raw) && text.includes("?")) {
    s.pending = pending;
    return pending.action === "place"
      ? review(pending.preview, pending.second)
      : ask("Nothing has changed yet. Say “" + pending.confirm + "” or “no”.");
  }
  const approved = approve.test(raw) || placeIt(text, pending);
  if (
    approved ||
    /^confirm (?:removal|leave|end|replacement|cancellation)$/.test(raw)
  ) {
    if (
      !pending ||
      (!approved && raw !== pending.confirm) ||
      (pending.action !== "place" &&
        raw !== pending.confirm &&
        !/^(?:yes|yes please|haan|haan ji)$/.test(raw))
    )
      return ask(
        "There’s no matching group confirmation. What would you like to review?",
      );
    if (pending.revision !== g.revision || pending.until <= db.clock())
      return changed();
    if (pending.action === "place") {
      if (!host) return hostOnly();
      try {
        const order = await call("place_order", {
          ...scope,
          confirmation_id: pending.preview.confirmation_id,
          confirm_high_value: !!pending.second,
        });
        return reply(
          "Group order placed at " + r.name + " for ₹" + order.total + ".",
          { kind: "placed", order },
        );
      } catch (e) {
        if (e.code === "PREVIEW") return changed();
        if (e.code !== "CONFIRM_AGAIN") throw e;
        s.pending = { ...pending, second: true };
        return review(pending.preview, true);
      }
    }
    if (pending.action === "cancel") {
      if (!host || !g.order_id || g.order_id !== pending.order)
        return hostOnly();
      const order = await call("cancel_order", { order_id: g.order_id });
      return reply("Your group order was cancelled.", {
        kind: "cancelled",
        order,
      });
    }
    const result = manage(pending.action, {
      ...editScope,
      ...(pending.seat ? { seat: pending.seat } : {}),
    });
    if (pending.action === "leave") {
      delete ctx.state.shared;
      return reply(
        host && !g.order_id
          ? "Group ended. Your personal cart is unchanged."
          : "You’ve left the group. Your personal cart is unchanged.",
      );
    }
    return inviteResult(
      g.id,
      result.invite,
      "The old invitation has been revoked." +
        (pending.seat ? " The guest and their items were removed." : ""),
    );
  }
  function confirm(action, what, word, extra = {}) {
    const prompt = "Confirm " + word;
    s.pending = {
      action,
      confirm: norm(prompt),
      revision: g.revision,
      until: db.clock() + 120000,
      ...extra,
    };
    return ask(what + " Say “" + norm(prompt) + "” or “no”.", [
      prompt,
      "Not now",
    ]);
  }
  if (
    (!g.order_id && /^cancel (?:my |the )?group order$/.test(raw)) ||
    /^(?:leave|end|close|disband)(?: (?:my |the |this )?(?:group|group order|shared cart))?$/.test(
      raw,
    )
  ) {
    if (!host && !raw.startsWith("leave")) return hostOnly();
    return host && !g.order_id
      ? confirm("leave", "End this group and discard everyone’s items?", "end")
      : confirm(
          "leave",
          g.order_id
            ? "Stop following this order?"
            : "Leave and remove your items?",
          "leave",
        );
  }
  if (g.order_id) {
    if (/^cancel (?:my |the )?(?:group )?order$/.test(raw)) {
      if (!host) return hostOnly();
      return confirm(
        "cancel",
        "Cancel the placed group order from " +
          r.name +
          " for ₹" +
          info.cart.total +
          "?",
        "cancellation",
        { order: g.order_id },
      );
    }
    return reply(
      "Group order at " +
        r.name +
        " · " +
        info.status.replaceAll("_", " ").toLowerCase() +
        ".\n" +
        lines(info.cart) +
        "\nTotal ₹" +
        info.cart.total +
        ".",
      { kind: "tracking", prompts: ["Leave group"] },
    );
  }
  if (
    /^(?:invite(?: my)? friends|invite|(?:show |get |copy |send |share |generate |create )?(?:the |my |a )?(?:group )?(?:invite )?link|group invite)$/.test(
      raw,
    )
  )
    return host
      ? reply(
          "Copy the current link from the group panel. If it’s unavailable, replace it to get a fresh invitation.",
          { prompts: ["Replace invite link"], copyInvite: true },
        )
      : hostOnly();
  if (
    /^(?:replace|rotate|reset|renew|revoke|regenerate|new|generate new|generate a new) (?:the |my )?(?:invite )?link$/.test(
      raw,
    )
  )
    return host
      ? confirm(
          "rotate",
          "Replace the link and revoke previous invitations?",
          "replacement",
        )
      : hostOnly();
  const remove =
    /^(?:kick|remove) (?:guest |member )?(.+?)(?: from (?:the )?group)?$/.exec(
      raw,
    );
  const member =
    remove && info.members.find((m) => norm(m.label) === remove[1]);
  if (
    remove &&
    (member ||
      /^(?:kick|remove (?:guest|member)) | from (?:the )?group$/.test(raw))
  ) {
    if (!host) return hostOnly();
    if (!member || member.seat === 1)
      return ask(
        "Which guest should I remove? Say “remove guest” followed by their exact display name.",
      );
    return confirm(
      "remove",
      "Remove " + member.label + ", their items and replace the invite link?",
      "removal",
      { seat: member.seat },
    );
  }
  const cart = await call("view_cart", scope);
  if (cart.revision !== g.revision) return changed();
  const mine = cart.items.filter((d) => d.seat === seat);
  const role = host ? "Host" : "Guest";
  const roster = info.members
    .map((m) => m.label + (m.seat === 1 ? " (host)" : ""))
    .join(", ");
  if (
    /^(?:checkout|check out|review|preview|place|confirm)(?: (?:the |our |my )?(?:group |shared )?(?:order|cart))?$/.test(
      raw,
    )
  ) {
    if (!host) return hostOnly();
    if (!cart.items.length)
      return ask("The group cart is empty. What should we add?", ["Show menu"]);
    if (
      cart.total > (s.filters?.max_price ?? Infinity) ||
      cart.items.some((d) => chatConflict(d, s.filters))
    )
      return refuse(
        "The shared cart conflicts with this chat’s limits. Review the items before checking out.",
      );
    const p = await call("preview_order", editScope);
    s.pending = {
      action: "place",
      revision: g.revision,
      until: p.expires_at,
      preview: p,
    };
    return review(p);
  }
  if (
    /^(?:show |view |open |who['’]s in |who is in |manage |resume |switch to |track |check )?(?:the |our |my |this )?(?:shared |group )?(?:group|cart|members|group members|order|status|group order|group cart)$/.test(
      raw,
    ) ||
    start.test(raw) ||
    withVenue.test(raw)
  ) {
    return reply(
      r.name + " · " + role + " · " + roster + "\n" + summary(cart),
      {
        prompts: [
          "Show menu",
          ...(host
            ? cart.items.length
              ? ["Review group order"]
              : ["Invite friends"]
            : ["Leave group"]),
        ],
      },
    );
  }
  return dishes(ctx, s, raw, { editScope, cart, mine, options, host, r });
}

async function dishes(
  ctx,
  s,
  raw,
  { editScope, cart, mine, options, host, r },
) {
  const { call, profile } = ctx;
  const q = raw
    .replace(/^please /, "")
    .replace(
      / (?:to|from|in) (?:my |the |our )?(?:group|shared) (?:order|cart)$/,
      "",
    )
    .replace(/ please$/, "");
  const input = parse(q, s.filters);
  const {
    filters,
    quantity,
    invalidQuantity,
    invalidSpice,
    contradictoryHeat,
    unknownAllergy,
  } = input;
  if (
    invalidSpice ||
    contradictoryHeat ||
    invalidQuantity ||
    quantity < 1 ||
    quantity > 99 ||
    unknownAllergy
  )
    return refuse(
      "I can’t verify those limits. Check the portions, spice level and listed allergens before trying again.",
    );
  s.filters = filters;
  if (
    !input.query &&
    /^(?:i am allergic|i’m allergic|i'm allergic|no |avoid |without |exclude )/.test(
      q,
    ) &&
    filters.exclude_allergens.length
  )
    return reply(
      "I’ll exclude " +
        filters.exclude_allergens.join(", ") +
        " in this conversation. For everyone’s cart, declare allergies in Food preferences before joining. Cross-contact is unverified.",
      { prompts: ["Show menu", "Show group cart"] },
    );
  const prompts = [
    "Show group cart",
    "Show menu",
    ...(host ? ["Review group order"] : []),
  ];
  const edit = async (args) => {
    const after = await call("add_to_cart", { ...editScope, ...args });
    return reply(
      "Updated your group items at " + r.name + ".\n" + summary(after),
      { kind: "cart", prompts },
    );
  };
  if (/^(?:clear|empty) my (?:group )?(?:items|picks|dishes|portions)$/.test(q))
    return edit({ mode: "clear" });
  const remove = /^remove (?:my )?(.+)$/.exec(q);
  const set =
    /^(?:make (?:it|that)|set (?:it|quantity) to|change (?:it )?to) (\d+)(?: (?:portions?|plates?))?(?: (?:of|for) (.+))?$/.exec(
      input.s,
    );
  const swap = /^(?:swap|replace) (?:my )?(.+?) (?:with|for) (.+)$/.exec(q);
  let old;
  if (remove || set || swap) {
    const name = remove?.[1] ?? set?.[2] ?? swap?.[1];
    const match = mine.filter(
      (d) => !name || name === "it" || norm(d.name) === name,
    );
    if (match.length !== 1)
      return ask(
        "I can edit only your own items. Which exact dish do you mean?",
        ["Show group cart"],
      );
    old = match[0];
    if (remove) return edit({ mode: "set", dish_id: old.id, quantity: 0 });
    if (set) {
      const n = Number(set[1]);
      if (
        n < 1 ||
        n > 99 ||
        (n > old.quantity &&
          (chatConflict(old, filters) ||
            cart.total + old.price * (n - old.quantity) >
              (filters.max_price ?? Infinity)))
      )
        return refuse(
          "That quantity conflicts with your limits. Your items are unchanged.",
        );
      return edit({ mode: "set", dish_id: old.id, quantity: n });
    }
  }
  const selected = pick(options?.items, q);
  if (choice(q) && !selected)
    return ask("Please choose an option from the latest menu.", ["Show menu"]);
  if (selected && options.revision !== cart.revision)
    return ask("The group changed. Please search the menu again.", [
      "Show menu",
    ]);
  const more = /^(?:show )?more$/.test(q) && options;
  const count =
    selected || more ? options.count : swap ? old.quantity : quantity;
  const replace = selected || more ? options.replace : old?.id;
  if (more && options.revision !== cart.revision)
    return ask("The group changed. Search again.", ["Show menu"]);
  const original = mine.find((d) => d.id === replace);
  const mineTotal = mine.reduce((sum, d) => sum + d.quantity * d.price, 0);
  const credit = original ? original.price * original.quantity : 0;
  const left =
    Math.min(
      (cart.budget ?? Infinity) - cart.total,
      profile.budget - mineTotal,
      (filters.max_price ?? Infinity) - cart.total,
    ) + credit;
  const command = /^(?:add|order|get)(?: me)? (.+)$/.exec(input.s);
  const term =
    swap?.[2] ??
    command?.[1]?.replace(
      /^(?:\d+\s+(?:(?:portions?|plates?) of )?|an? )/,
      "",
    ) ??
    q.replace(
      /^(?:show(?: me)?|find(?: me)?|search(?: for)?|suggest|recommend) /,
      "",
    );
  const browsing =
    /^(?:(?:the |our |my |group )*(?:menu|dishes|options|food)|what(?:'s| is) available|what can i (?:eat|add)|more|show more|something|surprise me)$/.test(
      term,
    );
  const timing = more
    ? mealRequest(options.meal ?? "", ctx.db.clock())
    : !selected && !command && !swap && !input.query
      ? mealRequest(q, ctx.db.clock())
      : undefined;
  const query = more
    ? options.query
    : browsing || selected || timing
      ? ""
      : (input.query ??
        (input.heatRequested ||
        (input.filters.max_price != null && /under|below/.test(term))
          ? ""
          : term));
  const { dishes: menu } = await call("get_menu", {
    restaurant_id: r.id,
    group_id: s.id,
  });
  let list = menu.filter(
    (d) =>
      d.price * count <= left &&
      !chatConflict(d, filters) &&
      (selected ? d.id === selected.id : norm(d.name).includes(query)),
  );
  const meal = timing?.meal;
  const matchesMeal = meal && list.filter((d) => meal.dishes.test(d.name));
  if (matchesMeal?.length) list = matchesMeal;
  const exact = list.filter((d) => norm(d.name) === term);
  if (!selected && exact.length) list = exact;
  if (!list.length)
    return refuse(
      "No matching group item fits the menu, restrictions and remaining budget at " +
        r.name +
        ". No changes made. Try “show menu” or check the group cart.",
    );
  // Only a whole, unqualified dish command or an explicit numbered pick can write.
  if (
    selected ||
    ((command || swap) && list.length === 1 && norm(list[0].name) === term)
  ) {
    return edit({
      dish_id: list[0].id,
      quantity: count,
      replace_dish_id: replace,
    });
  }
  const offset = more ? options.next : 0;
  const items = list.slice(offset, offset + 5);
  s.options = {
    revision: cart.revision,
    items: items.map((d) => ({ id: d.id, eta_minutes: d.eta_minutes })),
    meal: meal?.name.toLowerCase(),
    query,
    count,
    replace,
    next: offset + 5 < list.length ? offset + 5 : 0,
  };
  return reply(
    (replace
      ? "Choose a replacement for " + original.name
      : "Choose a dish to add to your group order") +
      " · " +
      count +
      (count === 1 ? " portion\n" : " portions\n") +
      show(
        items,
        (d) =>
          d.name +
          " · ₹" +
          d.price * count +
          " · spice " +
          d.spice_level +
          "/5 · " +
          d.eta_minutes +
          " min",
      ),
    {
      kind: "options",
      cardLead: meal
        ? matchesMeal.length
          ? meal.name +
            " picks at " +
            r.name +
            (timing.automatic ? " (IST)." : ".")
          : "No " +
            meal.name.toLowerCase() +
            " matches. Other eligible dishes at " +
            r.name +
            "."
        : replace
          ? "Choose a replacement for " + original.name + "."
          : "Choose a dish for your group order.",
      options: items.map((d) => d.name + " · ₹" + d.price * count),
      prompts: s.options.next ? ["Show more"] : [],
    },
  );
}

// A group turn never falls through to personal checkout or model generation.
export async function groupChat(text, ctx) {
  const { state, uid, db } = ctx;
  let s = state.shared;
  // "I would like to check out" is still "check out" once a group is open.
  const bare = s?.id ? unwrapped(norm(text)) : undefined;
  const raw = known.test(bare) ? bare : norm(text);
  function interrupt() {
    delete state.preview;
    if (s) {
      delete s.pending;
      delete s.label;
      delete s.options;
    }
  }
  if (/#join=/i.test(raw)) {
    interrupt();
    return reply(
      "Open the invitation in your browser and check your preferences before joining.",
    );
  }
  if (
    !ctx.personal &&
    !ctx.explore &&
    ctx.expectedGroup !== undefined &&
    ctx.expectedGroup !== (s?.id ?? (s ? "setup" : ""))
  ) {
    interrupt();
    return refuse(
      "This chat changed or expired. No action taken. Say “group order” to reconnect.",
    );
  }
  if (ctx.personal || ctx.explore || (s && exit.test(raw))) {
    if (s) {
      if (s.id) state.sharedLimits = { id: s.id, filters: s.filters };
      delete state.shared;
      delete state.preview;
      if (!ctx.personal && !ctx.explore)
        return reply(
          "Back to your personal cart. Say “group order” to return.",
        );
    }
    return;
  }
  if (!s && !start.test(raw) && !withVenue.test(raw) && !explicit.test(raw))
    return;
  delete state.preview;
  delete state.choices;
  delete state.pair;
  if (/^join (?:a |the )?group/.test(raw)) {
    interrupt();
    return reply(
      "Open the private invitation in your browser, check your food preferences and join. Then say “group order” here.",
    );
  }
  if (!approve.test(raw) && !placeIt(text, s?.pending)) {
    const blocked = boundary(raw, ctx.profile);
    if (blocked) {
      interrupt();
      return reply(blocked.text, { kind: blocked.kind });
    }
  }
  const g = currentRoom(db, uid);
  if (s?.id && s.id !== g?.id) {
    delete state.shared;
    return refuse(
      "Your previous group is no longer available. No action taken. Say “group order” to start again.",
    );
  }
  try {
    if (!g) {
      if (
        !s &&
        ((!start.test(raw) && !withVenue.test(raw)) ||
          /^(?:cancel|end|leave|track|review|place|checkout) /.test(raw))
      )
        return ask(
          "You’re not in a group. Start one or open a friend’s invitation.",
          ["Start a group order"],
        );
      s = state.shared ??= { filters: state.filters ?? {} };
      return await setup(ctx, s, text);
    }
    if (!s?.id) {
      const { restaurant } = groupInfo(db, uid, g);
      s = state.shared = {
        id: g.id,
        name: restaurant.name,
        filters:
          state.sharedLimits?.id === g.id
            ? state.sharedLimits.filters
            : (state.filters ?? {}),
      };
      if (approve.test(raw))
        return ask(
          "You’re now in " +
            restaurant.name +
            ". Please review the group before confirming.",
          ["Show group cart"],
        );
    }
    const result = await active(ctx, s, g, raw, text);
    return result;
  } catch (e) {
    delete s?.pending;
    if (e instanceof Problem) return refuse(e.message);
    throw e;
  }
}
