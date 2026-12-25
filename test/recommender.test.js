import { searchIntent } from "./fixtures.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { recommender } from "../src/recommender.js";
import { respond } from "../src/genie.js";
test("model advice is allowlisted and read-only until the user selects a dish", async (t) => {
  let args = searchIntent("Masala Dosa");
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    assert.equal(JSON.parse(body).response_format.type, "json_schema");
    assert.ok(!body.includes("City centre"));
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              tool_calls: [
                {
                  function: {
                    name: "extract_food_intent",
                    arguments: JSON.stringify(args),
                  },
                },
              ],
            },
          },
        ],
      }),
    );
  }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const recommend = recommender({
    CHAT_COMPLETIONS_URL: "http://127.0.0.1:" + server.address().port,
    CHAT_MODEL: "local-test",
  });
  const calls = [];
  const d = { name: "Masala Dosa", price: 150, eta_minutes: 14 };
  const result = await respond("I fancy a crispy fermented crepe", {
    state: {},
    profile: { city: "Bengaluru", budget: 500, address: "City centre" },
    recommend,
    call: async (name, params) => {
      calls.push(name);
      if (name === "view_cart") return { items: [], total: 0, revision: 0 };
      assert.equal(params.query, "masala dosa");
      if (name === "search_restaurants")
        return { restaurants: [{ id: "R001", name: "Test" }] };
      if (name === "get_menu") return { dishes: [d] };
      throw Error("Unexpected write");
    },
  });
  assert.equal(result.kind, "options");
  assert.deepEqual(calls, ["view_cart", "search_restaurants", "get_menu"]);
  args = { ...searchIntent("Masala Dosa"), confirmation_id: "invented" };
  assert.equal(await recommend("savoury crepe"), undefined);
  args = searchIntent("place_order");
  assert.equal(await recommend("savoury crepe"), undefined);
});

test("a plain suggestion never talks about the cheapest or the dearest dish", async () => {
  const facts = [];
  let line = "";
  const model = recommender(
    { CHAT_COMPLETIONS_URL: "https://model.example/v1", CHAT_MODEL: "m" },
    async (_, { body }) => {
      facts.push(JSON.parse(JSON.parse(body).messages[1].content));
      return new Response(
        "data: " +
          JSON.stringify({
            choices: [{ delta: { content: line }, finish_reason: "stop" }],
          }) +
          "\n\n",
      );
    },
  );
  const dish = (name, price) => ({
    name,
    price,
    spice_level: 1,
    eta_minutes: price,
    rating: 4,
  });
  const ask = (text) =>
    model.stream({
      text,
      result: { kind: "options" },
      state: {
        choices: { items: [dish("Dal Makhani", 286), dish("Brownie", 124)] },
      },
      onToken() {},
    });
  line = "Dal Makhani is a mild, comforting choice.";
  assert.equal(await ask("Suggest something for me"), line);
  assert.deepEqual(Object.keys(facts[0].items[0]), ["name", "heat"]);
  line =
    "Choose the cheapest Brownie or the most expensive dish on your budget.";
  await assert.rejects(ask("Suggest something for me"), /verified details/);
  line = "Brownie is the cheapest here.";
  assert.equal(await ask("What is cheap?"), line);
});
