import { test } from "node:test";
import assert from "node:assert/strict";
import { store } from "../src/store.js";
import { invoke } from "../src/commerce.js";
import { appFor } from "../src/app.js";
import { mount } from "../src/chat.js";
test(
  "authenticated event stream pushes status changes while an order ages",
  { timeout: 10000 },
  async (t) => {
    let now = 100000;
    const db = store(":memory:", () => now);
    const server = appFor(db, mount).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const controller = new AbortController();
    t.after(() => {
      controller.abort();
      server.closeAllConnections();
      server.close();
      db.close();
    });
    const { token } = await db.register({
      city: "Bengaluru",
      diet: "veg",
      allergens: [],
      budget: 500,
      address: "Demo",
    });
    const call = invoke.bind(null, db, db.authenticate(token));
    call("add_to_cart", { dish_id: "D2114" });
    const { confirmation_id } = call("preview_order", {});
    const { order_id } = call("place_order", { confirmation_id });
    const r = await fetch(
      "http://127.0.0.1:" + server.address().port + "/api/events",
      {
        signal: controller.signal,
        headers: { Authorization: "Bearer " + token },
      },
    );
    assert.match(r.headers.get("content-type"), /text\/event-stream/);
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
    async function next() {
      let buffer = "";
      while (!buffer.includes("\n\n")) {
        const part = await reader.read();
        if (part.done) throw Error("Unexpected end of event stream");
        buffer += part.value;
      }
      const { orders } = JSON.parse(buffer.split("\n\n")[0].slice(6));
      assert.equal(orders[0].order_id, order_id);
      return orders[0].status;
    }
    assert.equal(await next(), "PLACED");
    now += 90000;
    assert.equal(await next(), "OUT_FOR_DELIVERY");
  },
);
