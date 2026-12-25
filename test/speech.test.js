import { test } from "node:test";
import assert from "node:assert/strict";
import { speechService, withoutAddress } from "../src/speech.js";
import { harness } from "../scripts/harness.js";

const wav = Buffer.from("RIFF----WAVE");
const good = () =>
  Response.json({
    steps: [
      {
        type: "model_output",
        content: [{ type: "audio", data: wav.toString("base64") }],
      },
    ],
  });
const env = { GEMINI_API_KEY: "test-key", GENIE_MODE: "hybrid" };

test("Genie’s voice stays off without a key, in local mode, or by choice", () => {
  assert.equal(speechService({}), undefined);
  assert.equal(speechService({ ...env, GENIE_MODE: "local" }), undefined);
  assert.equal(speechService({ ...env, VOICE: "off" }), undefined);
});

test("a repeated line is spoken from memory, and only the text leaves", async () => {
  const sent = [];
  const speak = speechService(env, async (url, options) => {
    sent.push({
      url,
      headers: options.headers,
      body: JSON.parse(options.body),
    });
    return good();
  });
  const [a, b] = await Promise.all([speak("Hello"), speak("Hello")]);
  assert.deepEqual(a.audio, wav);
  assert.equal(a, b);
  assert.equal(sent.length, 1);
  assert.equal(new URL(sent[0].url).search, "");
  assert.equal(sent[0].headers["x-goog-api-key"], "test-key");
  assert.equal(sent[0].body.input[0].content[0].text, "Hello");
});

test("a model without quota rests while the next one speaks", async () => {
  let now = 0;
  const asked = [];
  const speak = speechService(
    env,
    async (_, { body }) => {
      const { model } = JSON.parse(body);
      asked.push(model);
      return model === "gemini-3.8-flash-lite-tts"
        ? new Response("", { status: 429 })
        : good();
    },
    () => now,
  );
  assert.equal((await speak("one")).model, "gemini-3.8-flash-tts");
  assert.equal((await speak("two")).model, "gemini-3.8-flash-tts");
  assert.equal(asked.length, 3);
  now = 600001;
  await speak("three");
  assert.equal(asked.at(-2), "gemini-3.8-flash-lite-tts");
});

test("failed or strange audio gives nothing and is not remembered", async () => {
  let reply = () => Response.json({ steps: [] });
  let now = 0;
  const speak = speechService(
    env,
    async () => reply(),
    () => now,
  );
  assert.equal(await speak("Hi"), undefined);
  now = 60001;
  reply = () => {
    throw Error("offline");
  };
  assert.equal(await speak("Hi"), undefined);
  now = 120002;
  reply = good;
  assert.ok(await speak("Hi"));
});

test("the speech route needs a session and never sends an address", async () => {
  assert.equal(
    withoutAddress("20 min to 4 MG Road.", "4 MG Road"),
    "20 min to your address.",
  );
  const heard = [];
  const app = await harness(undefined, (a) => {
    a.locals.speech = async (text) => {
      heard.push(text);
      return text.startsWith("quiet") ? undefined : { audio: wav, model: "m" };
    };
  });
  try {
    const post = (body, headers = {}) =>
      fetch(app.base + "/api/speech", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    assert.equal((await post({ text: "Hi" })).status, 401);
    const { token } = await (
      await fetch(app.base + "/api/eval/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet: "veg",
          city: "Pune",
          address: "4 MG Road",
        }),
      })
    ).json();
    const auth = { Authorization: "Bearer " + token };
    const r = await post({ text: "20 min to 4 MG Road." }, auth);
    assert.equal(r.headers.get("content-type"), "audio/wav");
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), wav);
    assert.deepEqual(heard, ["20 min to your address."]);
    assert.equal((await post({ text: "quiet" }, auth)).status, 204);
    assert.equal((await post({ text: "x".repeat(701) }, auth)).status, 400);
  } finally {
    app.close();
  }
});
