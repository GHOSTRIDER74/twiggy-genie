// Live synthetic probes. Simulate a failed Gemini request without sending traffic to Google.
import assert from "node:assert/strict";
import { createModel } from "../src/models.js";
import { harness } from "./harness.js";
const local = process.argv.includes("--local");
if (!local && !process.env.GROQ_API_KEY) throw Error("Provide GROQ_API_KEY");
const model = createModel(
  local
    ? { GENIE_MODE: "local", QWEN_MODEL: process.env.QWEN_MODEL }
    : {
        GENIE_MODE: "hybrid",
        GEMINI_API_KEY: "simulated-outage",
        GROQ_API_KEY: process.env.GROQ_API_KEY,
        GROQ_MODEL: process.env.GROQ_MODEL,
      },
  (url, options) => {
    if (url.hostname === "generativelanguage.googleapis.com")
      return Promise.resolve(new Response(null, { status: 503 }));
    if (url.hostname !== (local ? "127.0.0.1" : "api.groq.com"))
      throw Error("Unexpected host");
    const start = performance.now();
    return fetch(url, options).then(
      (resp) => {
        console.log(
          url.hostname,
          resp.status,
          Math.round(performance.now() - start),
          "ms to headers",
        );
        return resp;
      },
      (error) => {
        console.log(
          url.hostname,
          error.name,
          Math.round(performance.now() - start),
          "ms",
        );
        throw error;
      },
    );
  },
);
const app = await harness(model);
try {
  const { send, get } = await app.session({
    diet: "veg",
    city: "Bengaluru",
    budget: 1000,
    allergens: ["peanut"],
  });
  const r = await send("I fancy a crispy fermented crepe stuffed with potato");
  assert.equal(r.kind, "options");
  assert.match(r.text, /dosa/i);
  assert.match(r.search.dish, /dosa/i);
  assert.ok(r.search.budget <= 1000);
  assert.equal(r.stream, r.text);
  assert.ok(r.tokens > 0 && !r.fallback);
  assert.equal(
    r.model,
    local ? model.model : process.env.GROQ_MODEL || "openai/gpt-oss-120b",
  );
  assert.deepEqual(
    r.attempts.filter((a) => a.retry).map((a) => a.phase),
    local ? [] : ["matching", "writing"],
  );
  assert.equal((await get("cart")).total, 0);
  assert.equal((await get("orders")).length, 0);
  console.log(
    "Verified read-only dish matching and streamed response",
    r.model,
    r.tokens,
    "chunks",
  );
} finally {
  app.close();
}
