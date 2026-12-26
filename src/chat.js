import { currentPick, recommendationCards } from "./cards.js";
import { groupChat } from "./group-chat.js";
import { groupMarker } from "./groups.js";
import { z } from "zod";
import { failure, report } from "./errors.js";

import { memoryFor } from "./memory.js";
import { connect } from "./client.js";
import { Problem, ensure } from "./catalog.js";
import { respond, callTool } from "./genie.js";
import { mountMcp } from "./mcp.js";
import { invoke } from "./commerce.js";
import { tripView } from "./trip.js";

const input = z.strictObject({
  text: z.string().trim().min(1).max(600),
  personal: z.boolean().optional(),
  // A spoken reply never uses the model's opening line, so don't wait for one.
  aloud: z.boolean().optional(),
  pick: z
    .strictObject({
      setId: z.string().regex(/^[\w-]{32}$/),
      number: z.number().int().min(1).max(5),
    })
    .optional(),
  expectedGroup: z.string().max(32).optional(),
  explore: z
    .strictObject({
      restaurant_id: z.string().regex(/^R\d{3}$/),
      dish_id: z
        .string()
        .regex(/^D\d{4}$/)
        .optional(),
      action: z.enum(["ask", "add"]),
    })
    .refine((x) => x.action !== "add" || !!x.dish_id)
    .optional(),
  conversation: z.string().max(80).default("main"),
});
function scope(state) {
  if (!state.shared) return null;
  return { id: state.shared.id, name: state.shared.name ?? "Group setup" };
}
export function mount(app, db, recommend) {
  mountMcp(app, db);
  app.get("/api/chat/history", (req, res) => {
    const name = z.string().max(80).parse(req.query.conversation);
    const state = db.conversation(req.uid, name);
    res.json({
      turns: state.turns ?? [],
      trip: tripView(state.trip),
      ...(state.shared ? { group: scope(state) } : {}),
    });
  });
  const active = (app.locals.turns = new Set());
  app.post("/api/chat", async (req, res) => {
    const request = input.parse(req.body);
    const { text, conversation, explore, personal, expectedGroup } = request;
    const uid = req.uid;
    ensure(!active.has(uid), "BUSY", "Please wait for the last response.", 409);
    ensure(
      active.size < app.locals.config.limits.concurrentChats,
      "CAPACITY",
      "Genie is busy. Please try again shortly.",
      503,
    );
    const state = db.conversation(uid, conversation);
    ensure(
      currentPick(state, request),
      "STALE",
      "These recommendations have changed. Ask for fresh options.",
      409,
    );
    const controller = new AbortController();
    const { signal } = controller;
    res.once("close", () => controller.abort());
    const history = (state.turns ?? [])
      .filter((t) => !t.shared && t.kind !== "memory" && t.kind !== "refuse")
      .map((t) => t.user);
    const profile = db.user(uid).profile;
    res
      .set({
        "Content-Type": "application/x-ndjson",
        "X-Accel-Buffering": "no",
      })
      .flushHeaders();
    const emit = (event) => {
      if (!res.destroyed) res.write(JSON.stringify(event) + "\n");
    };
    let client;
    active.add(uid);
    try {
      // Use the server's bound port, never a URL derived from untrusted Host headers.
      client = await connect(
        "http://127.0.0.1:" + req.socket.localPort + "/mcp",
        req.token,
      );
      const call = (name, args) => {
        signal.throwIfAborted();
        return callTool(client, name, args, emit);
      };
      // The selected model belongs to this turn only, even for concurrent users.
      let writer;
      function attempts(phase) {
        let current;
        const announce = (model) => {
          if (current === model) return;
          if (phase === "writing") writer = model;
          emit({ type: "model", phase, model, retry: Boolean(current) });
          current = model;
        };
        announce(recommend.model);
        return announce;
      }
      const shared = await groupChat(text, {
        state,
        db,
        uid,
        profile,
        call,
        explore,
        personal,
        expectedGroup,
        manage: (action, args) => {
          signal.throwIfAborted();
          db.authenticate(req.token);
          return app.locals.manageGroup(uid, action, args);
        },
      });
      const result =
        shared ??
        (await respond(text, {
          state,
          now: db.clock(),
          explore,
          call,
          profile,
          memory: memoryFor(db, uid),
          weather: () => app.locals.weather?.(profile.city),
          explain: (search) => emit({ type: "intent", search }),
          history: () => db.recentOrders(uid),
          joined: () => db.joinedOrders(uid),
          ordered: () => db.history(uid).length > 0,
          recommend: recommend
            ? async (input) => {
                return recommend(input, {
                  history,
                  signal,
                  onAttempt: attempts("matching"),
                });
              }
            : undefined,
        }));
      let introduction = "";
      if (
        !shared &&
        !request.aloud &&
        !result.grounded &&
        recommend?.stream &&
        ["preview", "options", "compare"].includes(result.kind)
      ) {
        try {
          introduction = await recommend.stream({
            onAttempt: attempts("writing"),
            text,
            history,
            result,
            state,
            signal,
            onToken: (token) =>
              emit({ type: "delta", text: token, source: "model" }),
          });
        } catch {
          emit({ type: "fallback" });
        }
      }
      signal.throwIfAborted();
      const fullText = introduction
        ? introduction + "\n\n" + result.text
        : result.text;
      const cards = recommendationCards(result, state);
      state.turns = [
        ...(state.turns ?? []),
        {
          user: /#join=/i.test(text) ? "Group invitation" : text,
          reply: fullText,
          cards,
          cardIntro: cards ? introduction : undefined,
          kind: result.kind,
          ...(shared ? { shared: true } : {}),
        },
      ].slice(-12);
      const cart = invoke(db, uid, "view_cart", {});
      db.remember(uid, conversation, state);
      // Display the authoritative receipt separately from the model's live commentary.
      emit({
        type: "delta",
        source: "commerce",
        text: (introduction ? "\n\n" : "") + result.text,
      });
      emit({
        type: "done",
        kind: result.kind,
        options: result.options,
        cards,
        group: scope(state),
        groupInvite: result.groupInvite,
        copyInvite: result.copyInvite,
        prompts: result.prompts,
        shared: !!shared,
        browse: result.browse,
        text: fullText,
        model: introduction ? writer : undefined,
        order: result.order,
        trip: shared ? undefined : result.trip,
        cart,
      });
    } catch (e) {
      delete state.preview;
      if (state.shared) delete state.shared.pending;
      try {
        db.remember(uid, conversation, state);
      } catch {
        report(req, "CHAT_SAVE");
      }
      if (!res.destroyed) {
        const problem = failure(e, req);
        emit({
          type: "done",
          kind: "error",
          group: scope(state),
          code: problem.code,
          requestId: req.requestId,
          text:
            problem.message +
            (problem.status >= 500 ? " Reference " + req.requestId : ""),
        });
      }
    } finally {
      await client?.close().catch(() => report(req, "CLIENT_CLOSE"));
      active.delete(uid);
      res.end();
    }
  });
  app.get("/api/events", (req, res) => {
    res
      .set({
        "Content-Type": "text/event-stream",
        "X-Accel-Buffering": "no",
        "Cache-Control": "no-cache",
      })
      .flushHeaders();
    app.locals.streams.add(res);
    res.once("close", () => app.locals.streams.delete(res));
    let last = "";
    function tick() {
      try {
        db.authenticate(req.token);
        if (res.writableNeedDrain) return;
        const orders = db.followed(req.uid).slice(0, 5);
        const message = JSON.stringify({
          orders,
          group: groupMarker(db, req.uid),
          cart: invoke(db, req.uid, "view_cart", {}),
        });
        res.write(
          message !== last ? "data: " + message + "\n\n" : ": tick\n\n",
        );
        last = message;
      } catch (err) {
        if (!(err instanceof Problem)) report(req, "EVENT_STREAM");
        res.end();
      }
    }
    const interval = setInterval(tick, 2500);
    db.groupEvents.on(req.uid, tick);
    res.once("close", () => {
      clearInterval(interval);
      db.groupEvents.off(req.uid, tick);
    });
    tick();
  });
}
