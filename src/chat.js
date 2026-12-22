import { z } from "zod";

import { memoryFor } from "./memory.js";
import { connect } from "./client.js";
import { Problem, ensure } from "./catalog.js";
import { respond, callTool } from "./genie.js";
import { mountMcp } from "./mcp.js";
import { invoke } from "./commerce.js";

const input = z.strictObject({
  text: z.string().trim().min(1).max(600),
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
export function mount(app, db, recommend) {
  mountMcp(app, db);
  app.get("/api/chat/history", (req, res) => {
    const name = z.string().max(80).parse(req.query.conversation);
    const state = db.conversation(req.uid, name);
    res.json({ turns: state.turns ?? [] });
  });
  const active = new Set();
  app.post("/api/chat", async (req, res) => {
    const { text, conversation, explore } = input.parse(req.body);
    const uid = req.uid;
    ensure(!active.has(uid), "BUSY", "Please wait for the last response.", 409);
    active.add(uid);
    const state = db.conversation(uid, conversation);
    const controller = new AbortController();
    const { signal } = controller;
    res.once("close", () => controller.abort());
    const history = (state.turns ?? [])
      .filter((t) => t.kind !== "memory" && t.kind !== "refuse")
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
      const result = await respond(text, {
        state,
        explore,
        call,
        profile,
        memory: memoryFor(db, uid),
        explain: (search) => emit({ type: "intent", search }),
        history: () => db.recentOrders(uid),
        recommend: recommend
          ? async (input) => {
              return recommend(input, {
                history,
                signal,
                onAttempt: attempts("matching"),
              });
            }
          : undefined,
      });
      let introduction = "";
      if (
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
      // Display the authoritative receipt separately from the model's live commentary.
      emit({
        type: "delta",
        source: "commerce",
        text: (introduction ? "\n\n" : "") + result.text,
      });
      const fullText = introduction
        ? introduction + "\n\n" + result.text
        : result.text;
      state.turns = [
        ...(state.turns ?? []),
        { user: text, reply: fullText, kind: result.kind },
      ].slice(-12);
      db.remember(uid, conversation, state);
      emit({
        type: "done",
        kind: result.kind,
        options: result.options,
        browse: result.browse,
        text: fullText,
        model: introduction ? writer : undefined,
        order: result.order,
        cart: invoke(db, uid, "view_cart", {}),
      });
    } catch (e) {
      delete state.preview;
      db.remember(uid, conversation, state);
      if (!(e instanceof Problem)) console.error(e.message);
      emit({
        type: "done",
        kind: "error",
        text:
          e instanceof Problem
            ? e.message
            : "I couldn’t complete that request. Check your cart or order history before retrying.",
      });
    } finally {
      await client?.close();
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
    let last = "";
    function tick() {
      try {
        db.authenticate(req.token);
        const orders = db.history(req.uid).slice(0, 5);
        const message = JSON.stringify({
          orders,
          cart: invoke(db, req.uid, "view_cart", {}),
        });
        res.write(
          message !== last ? "data: " + message + "\n\n" : ": tick\n\n",
        );
        last = message;
      } catch {
        res.end();
      }
    }
    const interval = setInterval(tick, 2500);
    res.once("close", () => clearInterval(interval));
    tick();
  });
}
