import { test } from "node:test";
import assert from "node:assert/strict";
import { onList, portionsOf, several } from "../src/choices.js";
import { harness } from "../scripts/harness.js";

test("every way of pointing at the list reaches one numbered dish", () => {
  for (const [said, meant] of [
    ["add the lowest cost option there", "take the cheapest one"],
    ["give me the least expensive one from those", "take the cheapest one"],
    ["the cheaper one", "take the cheapest one"],
    ["can you add the most affordable to my cart", "take the cheapest one"],
    ["add the priciest", "take the most expensive one"],
    ["i want the least spicy dish", "take the mildest one"],
    ["i'll have the best rated of these", "take the best rated one"],
    ["the one", "option 1"],
    ["number two please", "option 2"],
    ["i want the 2nd dish you showed me", "option 2"],
    ["the last one", "option 3"],
    ["what about the last one", "tell me about option 3"],
    ["is the first one spicy", "tell me about option 1"],
    ["how much does the second one cost", "tell me about option 2"],
    ["which one is the best", "which is the best rated"],
    ["sabse sasta wala add karo", "take the cheapest one"],
  ])
    assert.equal(onList(said, 3), meant, said);
  for (const other of [
    "cheaper",
    "something cheaper",
    "add one",
    "i want two",
    "the cheapest dosa",
    "best restaurant",
    "show me the fastest biryani",
    "last order",
  ])
    assert.equal(onList(other, 3), other);
  assert.deepEqual(several("add the first and the third", 3), [0, 2]);
  assert.deepEqual(several("add all three", 3), [0, 1, 2]);
  assert.equal(several("dal makhani and rice", 3), undefined);
  assert.deepEqual(portionsOf("two of the second one", 3), {
    said: "option 2",
    quantity: 2,
  });
  assert.equal(portionsOf("two of the dosas", 3), undefined);
});

test("Genie answers about the list it just showed", async () => {
  const app = await harness();
  try {
    const { send } = await app.session({ diet: "nonveg", city: "Bengaluru" });
    const list = async (chat) =>
      (await send("Suggest something for me", chat)).cards.items;
    const price = (d) => d.price;
    const lowest = Math.min(...(await list("a")).map(price));
    let r = await send("Add the lowest cost option there.", "a");
    assert.equal(r.kind, "preview");
    assert.equal(r.cart.total, lowest);
    await send("clear cart", "a");

    // A reply it can't read keeps the list instead of dropping it.
    const items = await list("b");
    r = await send("hmm the wobbly blue thing", "b");
    assert.equal(r.kind, "clarify");
    assert.deepEqual(
      r.options,
      items.map((d) => d.name),
    );
    r = await send("the last one", "b");
    assert.equal(r.cart.items[0].id, items[2].id);
    await send("clear cart", "b");

    const [first, , third] = await list("c");
    r = await send("add the first and the third", "c");
    assert.equal(r.cart.items[0].id, first.id);
    assert.match(r.text, new RegExp(third.name.split(" (")[0]));

    await send("clear cart", "d");
    const spicy = (await send("show spicy options", "d")).cards.items;
    r = await send("something cheaper", "d");
    for (const d of r.cards?.items ?? r.cart.items)
      assert.ok(d.price < Math.min(...spicy.map(price)));
  } finally {
    app.close();
  }
});

test("a list stays usable after one dish from it is in the cart", async () => {
  const app = await harness();
  try {
    const { send } = await app.session({ diet: "nonveg", city: "Bengaluru" });
    await send("Show menu from Biryani Express 31");
    await send("add the cheapest one");
    const r = await send("also add the second one");
    assert.equal(r.kind, "preview");
    assert.equal(r.cart.items.length, 2);
    // Asking about calories is a question, so ordering still works.
    await send("clear cart");
    await send("what's good here");
    assert.equal(
      (await send("how many calories does it have")).kind,
      "details",
    );
    assert.equal((await send("add the first one")).kind, "preview");
  } finally {
    app.close();
  }
});

test("a question about restaurants always gets restaurants", async () => {
  const app = await harness();
  try {
    const ask = "I want Biryani which is the best restaurant around me";
    const south = await app.session({ diet: "nonveg", city: "Bengaluru" });
    let r = await south.send(ask);
    assert.match(r.text, /^No menu lists biryani in Bengaluru\./);
    assert.match(r.text, /open restaurants in Bengaluru/);
    assert.equal(r.cart.items.length, 0);
    r = await south.send("the second one");
    assert.equal(r.kind, "options");

    const { send } = await app.session({ diet: "nonveg", city: "Hyderabad" });
    for (const text of [
      ask,
      "I want to order biryani, which is the best restaurant?",
      "where can I get good biryani",
    ])
      assert.match((await send(text)).text, /fit your search for biryani/);
  } finally {
    app.close();
  }
});
