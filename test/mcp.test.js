import { test } from "node:test";
import assert from "node:assert/strict";
import { store } from "../src/store.js";
import { appFor } from "../src/app.js";
import { mountMcp } from "../src/mcp.js";
import { connect } from "../src/client.js";
test("Streamable HTTP discovery and checkout via official MCP client", async (t) => {
  const db = store(":memory:");
  const server = appFor(db, mountMcp).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const url = "http://127.0.0.1:" + server.address().port;
  t.after(() => {
    server.close();
    db.close();
  });
  assert.equal((await fetch(url + "/mcp", { method: "POST" })).status, 401);
  const make = async () => {
    const { token } = await (
      await fetch(url + "/api/eval/token", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          diet: "veg",
          city: "Bengaluru",
          allergens: ["peanut"],
          budget: 500,
        }),
      })
    ).json();
    const client = await connect(url + "/mcp", token);
    t.after(() => client.close());
    return client;
  };
  const a = await make(),
    b = await make();
  const { tools } = await a.listTools();
  assert.equal(tools.length, 8);
  assert.ok(
    tools.every(
      (t) =>
        t.inputSchema.type === "object" && t.outputSchema.type === "object",
    ),
  );
  const call = (name, args = {}, client = a) =>
    client.callTool({ name, arguments: args });
  const read = async (...args) => {
    const result = await call(...args);
    assert.ok(!result.isError, result.content[0].text);
    return result.structuredContent;
  };
  const full = await read("search_restaurants", {
    include_dishes: true,
    similar_to: "fried rice",
    max_spice: 2,
    max_price: 300,
  });
  assert.ok(full.restaurants.length);
  for (const r of full.restaurants) {
    assert.ok(r.matching_dishes.some((d) => d.id === r.best_match.id));
    assert.ok(
      r.matching_dishes.every(
        (d) =>
          d.restaurant_id === r.id &&
          d.veg_type === "veg" &&
          d.spice_level <= 2 &&
          d.price <= 300 &&
          !d.allergens.includes("peanut"),
      ),
    );
  }
  const cold = await read("get_menu", {
    restaurant_id: "R001",
    min_spice: 0,
    max_spice: 0,
  });
  assert.ok(cold.dishes.some((d) => d.id === "D0013" && d.spice_level === 0));
  assert.ok(
    (await call("get_menu", { restaurant_id: "R001", max_spice: -1 })).isError,
  );
  const filters = {
    max_eta: 30,
    min_spice: 4,
    max_price: 300,
    exclude_allergens: ["peanuts"],
  };
  const [r] = (await read("search_restaurants", filters)).restaurants;
  const [d] = (await read("get_menu", { ...filters, restaurant_id: r.id }))
    .dishes;
  const edit = { dish_id: d.id };
  await read("add_to_cart", edit);
  assert.equal((await read("view_cart", {}, b)).total, 0);
  assert.ok((await call("place_order")).isError);
  const { confirmation_id } = await read("preview_order");
  assert.ok((await call("place_order", { confirmation_id }, b)).isError);
  const results = await Promise.all(
    [1, 2].map(() => call("place_order", { confirmation_id })),
  );
  assert.equal(results.filter((r) => !r.isError).length, 1);
  const { order_id } = results.find((r) => !r.isError).structuredContent;
  assert.equal((await read("track_order", { order_id })).status, "PLACED");
  assert.equal((await read("cancel_order", { order_id })).status, "CANCELLED");
});
