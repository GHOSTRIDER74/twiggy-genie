import { z } from "zod";
import { setTimeout as pause } from "node:timers/promises";
import { connect } from "./client.js";
import { Problem, ensure } from "./catalog.js";
import { respond, callTool } from "./genie.js";
import { mountMcp } from "./mcp.js";
import { invoke } from "./commerce.js";

const input = z.strictObject({
  text: z.string().trim().min(1).max(600),
  conversation: z.string().max(80).default("main"),
});
export function mount(app, db, recommend) {
  mountMcp(app, db);
  const sessions = new Map();
  const active = new Set();
  app.post("/api/chat", async (req, res) => {
    const { text, conversation } = input.parse(req.body);
    const uid = req.uid,
      key = uid + "/" + conversation;
    ensure(!active.has(uid), "BUSY", "Please wait for the last response.", 409);
    active.add(uid);
    for (const [k, v] of sessions)
      if (v.time < Date.now() - 1800000) sessions.delete(k);
    const state = sessions.get(key) ?? {};
    state.time = Date.now();
    sessions.set(key, state);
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
      const call = (name, args) => callTool(client, name, args, emit);
      const result = await respond(text, {
        state,
        call,
        profile: db.user(uid).profile,
        history: () => db.history(uid),
        recommend,
      });
      for (const delta of result.text.match(/[\s\S]{1,28}(?:\s|$)|\S+\s*/g) ?? [
        result.text,
      ]) {
        emit({ type: "delta", text: delta });
        await pause(12);
      }
      emit({
        type: "done",
        kind: result.kind,
        options: result.options,
        text: result.text,
        order: result.order,
        cart: invoke(db, uid, "view_cart", {}),
      });
    } catch (e) {
      delete state.preview;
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
      active.delete(uid);
      res.end();
      await client?.close();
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
