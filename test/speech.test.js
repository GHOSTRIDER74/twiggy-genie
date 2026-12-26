import { test } from "node:test";
import assert from "node:assert/strict";
import { speechService, withoutAddress } from "../src/speech.js";
import { harness } from "../scripts/harness.js";

const pcm = Buffer.from("samples!");
const event = (data) => "event: x\ndata: " + JSON.stringify(data) + "\n\n";
const sound = (bytes) =>
  event({
    event_type: "step.delta",
    delta: { type: "audio", data: bytes.toString("base64") },
  });
const good = () =>
  new Response(
    event({ event_type: "interaction.created" }) +
      sound(pcm.subarray(0, 3)) +
      sound(pcm.subarray(3)) +
      "event: done\ndata: [DONE]\n\n",
  );
const heardFrom = async (clip) =>
  Buffer.concat(await Array.fromAsync(clip.audio));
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
  assert.deepEqual(await heardFrom(a), pcm);
  assert.deepEqual(await heardFrom(b), pcm);
  assert.equal(a, b);
  assert.equal(sent.length, 1);
  assert.equal(new URL(sent[0].url).search, "");
  assert.equal(sent[0].headers["x-goog-api-key"], "test-key");
  assert.equal(sent[0].body.stream, true);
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
  let reply = () =>
    new Response(event({ event_type: "interaction.completed" }));
  let now = 0;
  const speak = speechService(
    env,
    async () => reply(),
    () => now,
  );
  assert.equal(await speak("Hi"), undefined);
  now = 300001;
  reply = () => {
    throw Error("offline");
  };
  assert.equal(await speak("Hi"), undefined);
  now = 600002;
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
      return text.startsWith("quiet")
        ? undefined
        : { audio: [pcm], model: "m" };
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
    assert.equal(
      r.headers.get("content-type"),
      "audio/l16; rate=24000; channels=1",
    );
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), pcm);
    assert.deepEqual(heard, ["20 min to your address."]);
    assert.equal((await post({ text: "quiet" }, auth)).status, 204);
    assert.equal((await post({ text: "x".repeat(701) }, auth)).status, 400);
  } finally {
    app.close();
  }
});

test("a reply starts with its first sound, and a broken one is not kept", async () => {
  let line;
  const speak = speechService(env, async () => {
    const body = new ReadableStream({ start: (c) => (line = c) });
    setTimeout(() => line.enqueue(Buffer.from(sound(pcm))));
    return new Response(body);
  });
  // The stream is still open here, so the whole reply can't have arrived.
  const clip = await speak("Long reply");
  const pieces = clip.audio[Symbol.asyncIterator]();
  assert.deepEqual((await pieces.next()).value, pcm);
  assert.equal(await speak("Long reply"), clip);
  line.error(Error("cut"));
  await assert.rejects(pieces.next());
  assert.notEqual(await speak("Long reply"), clip);
  line.close();
});

test("a silent service gives up within two seconds and says when to return", async () => {
  let now = 0;
  const speak = speechService(
    env,
    (_, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason)),
      ),
    () => now,
  );
  const start = performance.now();
  assert.equal(await speak("Hi"), undefined);
  assert.ok(performance.now() - start < 2500);
  assert.equal(speak.wait(), 300000);
  now = 300001;
  assert.equal(speak.wait(), 0);
});

test("a spent daily allowance rests longer than a busy minute", async () => {
  const refuse = (quotaId) =>
    speechService(
      { ...env, GEMINI_TTS_MODEL: "one" },
      async () => Response.json({ error: { quotaId } }, { status: 429 }),
      () => 0,
    );
  const daily = refuse("GenerateRequestsPerDayPerProjectPerModel-FreeTier");
  const minute = refuse("GenerateRequestsPerMinutePerProject");
  await Promise.all([daily("Hi"), minute("Hi")]);
  assert.equal(daily.wait(), 3600000);
  assert.equal(minute.wait(), 600000);
});

test("a spoken turn answers without waiting for the model's opening line", async (t) => {
  let written = 0;
  const model = async () => undefined;
  model.stream = async () => (written++, "Here is a good one.");
  const app = await harness(model);
  t.after(app.close);
  const { token } = await (
    await fetch(app.base + "/api/eval/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", city: "Bengaluru", budget: 1000 }),
    })
  ).json();
  const say = async (body) => {
    const r = await fetch(app.base + "/api/chat", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    });
    return JSON.parse((await r.text()).trim().split("\n").at(-1));
  };
  const spoken = await say({ text: "order masala dosa", aloud: true });
  assert.equal(spoken.kind, "preview");
  assert.equal(written, 0);
  await say({ text: "make it two" });
  assert.equal(written, 1);
});
