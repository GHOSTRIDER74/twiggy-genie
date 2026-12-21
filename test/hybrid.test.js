import { searchIntent } from "./fixtures.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createModel } from "../src/models.js";
import { harness } from "../scripts/harness.js";

const settings = {
  GENIE_MODE: "hybrid",
  GEMINI_API_KEY: "test-google",
  GROQ_API_KEY: "test-groq",
};
test("recognized keys in the wrong provider slot never leave the process", () => {
  for (const entry of [
    { GEMINI_API_KEY: "gsk_mock" },
    { GROQ_API_KEY: "AIzaMock" },
  ])
    assert.throws(
      () => createModel({ ...settings, ...entry }),
      /provider assigned/,
    );
});
const google = "generativelanguage.googleapis.com",
  groq = "api.groq.com";
const profile = {
  city: "Bengaluru",
  diet: "veg",
  budget: 1000,
  address: "Private apartment",
  allergens: ["peanut"],
};
const dish = (name) =>
  Response.json({
    choices: [
      {
        message: {
          tool_calls: [
            {
              function: {
                name: "extract_food_intent",
                arguments: JSON.stringify(searchIntent(name)),
              },
            },
          ],
        },
      },
    ],
  });
const stream = (text, finish = true) =>
  new Response(
    "data: " +
      JSON.stringify({ choices: [{ delta: { content: text } }] }) +
      "\n\n" +
      (finish ? "data: [DONE]\n\n" : ""),
  );
test("cloud keys stay scoped, redirects disabled, Groq gets reasoning headroom on invalid primary selection", async () => {
  const calls = [];
  const model = createModel(settings, async (url, opts) => {
    calls.push({
      host: url.hostname,
      auth: opts.headers.Authorization,
      redirect: opts.redirect,
      body: JSON.parse(opts.body),
    });
    return dish(url.hostname === google ? "unlisted" : "Masala Dosa");
  });
  assert.equal((await model("crispy potato crepe")).dish, "Masala Dosa");
  assert.deepEqual(
    calls.map((c) => [c.host, c.auth, c.redirect]),
    [
      [google, "Bearer test-google", "error"],
      [groq, "Bearer test-groq", "error"],
    ],
  );
  assert.equal(calls[0].body.max_tokens, 256);
  assert.equal(calls[1].body.max_tokens, 512);
  assert.equal(calls[1].body.reasoning_effort, "low");
  assert.equal(calls[1].body.tool_choice.function.name, "extract_food_intent");
});
test("abstention stays ambiguous and client cancellation stops failover", async () => {
  const calls = [];
  const model = createModel(settings, async (url) => {
    calls.push(url.hostname);
    return dish("unsure");
  });
  assert.equal(await model("something"), undefined);
  assert.deepEqual(calls, [google]);
  const controller = new AbortController();
  const cancelled = createModel(settings, async (url) => {
    calls.push(url.hostname);
    controller.abort();
    throw Error("closed");
  });
  await assert.rejects(cancelled("crepe", { signal: controller.signal }), {
    name: "AbortError",
  });
  assert.deepEqual(calls, [google, google]);
});
test("local mode is loopback only, disabled mode and empty hybrid need no provider", async () => {
  const calls = [];
  const model = createModel(
    {
      ...settings,
      GENIE_MODE: "local",
      CHAT_API_KEY: "private",
      CHAT_COMPLETIONS_URL: "https://example.org",
    },
    async (url, opts) => {
      calls.push([
        url.hostname,
        opts.headers.Authorization,
        JSON.parse(opts.body).model,
      ]);
      return Response.json({
        choices: [
          { message: { content: JSON.stringify(searchIntent("Idli Sambar")) } },
        ],
      });
    },
  );
  assert.equal((await model("rice cakes")).dish, "Idli Sambar");
  assert.deepEqual(calls, [["127.0.0.1", undefined, "qwen3:4b-instruct"]]);
  assert.equal(createModel({ ...settings, GENIE_MODE: "off" }), undefined);
  assert.equal(createModel({ GENIE_MODE: "hybrid" }), undefined);
});
test("partial stream failure resets only commentary and never repeats cart writes", async (t) => {
  const requests = [];
  const model = createModel(settings, async (url, opts) => {
    requests.push([url.hostname, opts.body]);
    return url.hostname === google
      ? stream("Unfinished", false)
      : stream("Try the dosa.");
  });
  const api = await harness(model);
  t.after(api.close);
  const { send, get } = await api.session(profile);
  const r = await send("Order a masala dosa");
  assert.equal(r.kind, "preview");
  assert.equal(r.calls.filter((name) => name === "add_to_cart").length, 1);
  assert.equal(r.calls.filter((name) => name === "preview_order").length, 1);
  assert.deepEqual(
    r.attempts.map((x) => x.retry),
    [false, true],
  );
  assert.equal(r.model, "openai/gpt-oss-120b");
  assert.equal(r.text, r.stream);
  assert.match(r.text, /^Try the dosa\./);
  assert.doesNotMatch(r.text, /Unfinished/);
  assert.doesNotMatch(
    JSON.stringify(requests),
    /Private apartment|confirmation_id|test-google|test-groq/,
  );
  assert.doesNotMatch(
    JSON.stringify(await get("chat/history?conversation=main")),
    /Unfinished/,
  );
  assert.equal((await send("yes")).kind, "placed");
  assert.equal(requests.length, 2);
  assert.equal((await get("orders")).length, 1);
});
test("rate limit then unsafe prose still leaves a verified preview and no order", async (t) => {
  const requests = [];
  const api = await harness(
    createModel(settings, async (url) => {
      requests.push(url.hostname);
      return url.hostname === google
        ? new Response(null, { status: 429 })
        : stream("Order confirmed!");
    }),
  );
  t.after(api.close);
  const { send, get } = await api.session(profile);
  const r = await send("order a masala dosa");
  assert.deepEqual(requests, [google, groq]);
  assert.equal(r.kind, "preview");
  assert.equal(r.model, undefined);
  assert.equal(r.fallback, true);
  assert.equal(r.stream, r.text);
  assert.doesNotMatch(r.text, /Order confirmed/);
  assert.equal((await get("orders")).length, 0);
});
test("a cloud outage leaves semantic matching read-only and the next turn retries Gemini", async (t) => {
  const calls = [];
  const api = await harness(
    createModel(settings, async (url, opts) => {
      calls.push(url.hostname);
      if (calls.length <= 2) throw new DOMException("late", "TimeoutError");
      return JSON.parse(opts.body).stream
        ? stream("Try Masala Dosa.")
        : dish("Masala Dosa");
    }),
  );
  t.after(api.close);
  const { send, get } = await api.session(profile);
  assert.equal((await send("a crispy potato crepe")).kind, "clarify");
  const r = await send("a crispy potato crepe");
  assert.equal(r.kind, "options");
  assert.equal(r.model, "gemini-3.5-flash-lite");
  assert.deepEqual(calls, [google, groq, google, google]);
  assert.equal((await get("cart")).items.length, 0);
});

test("cumulative provider usage is recorded just once per stream", async () => {
  const measurements = [];
  const fragments = [1, 10, 10].map(
    (n, i) =>
      "data: " +
      JSON.stringify({
        choices: [{ delta: { content: ["Try ", "dosa.", ""][i] } }],
        usage: { prompt_tokens: 100, completion_tokens: n },
      }) +
      "\n\n",
  );
  const model = createModel(
    settings,
    async () => new Response(fragments.join("") + "data: [DONE]\n\n"),
    (model, usage) => measurements.push([model, usage]),
  );
  const reply = await model.stream({
    text: "show options",
    result: { kind: "options" },
    state: { choices: { items: [{ name: "Masala Dosa", spice_level: 3 }] } },
    onToken: () => {},
  });
  assert.equal(reply, "Try dosa.");
  assert.deepEqual(measurements, [
    ["gemini-3.5-flash-lite", { prompt_tokens: 100, completion_tokens: 10 }],
  ]);
});
