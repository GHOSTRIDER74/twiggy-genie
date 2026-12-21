import { readFileSync, writeFileSync } from "node:fs";
import { judge } from "./judge.js";
import { harness } from "./harness.js";
const intents = JSON.parse(readFileSync("twiggy_genie_v1/intents.json"));
import { recommender } from "../src/recommender.js";
import { createModel } from "../src/models.js";
import { setTimeout as wait } from "node:timers/promises";
const hybrid = process.argv.includes("--hybrid");
// Standard USD per million input, cached input and output tokens. See README for sources.
const rates = {
  "gemini-3.5-flash-lite": [0.3, 0.3, 2.5],
  "openai/gpt-oss-120b": [0.33, 0.17, 0.71],
};
let usage = [];
function measure(model, u) {
  if (
    !Object.hasOwn(rates, model) ||
    !Number.isFinite(u?.prompt_tokens) ||
    !Number.isFinite(u.completion_tokens)
  )
    return;
  const [input, cached, output] = rates[model],
    hits = u.prompt_tokens_details?.cached_tokens ?? 0;
  usage.push({
    model,
    input: u.prompt_tokens,
    output: u.completion_tokens,
    cached: hits,
    usd:
      ((u.prompt_tokens - hits) * input +
        hits * cached +
        u.completion_tokens * output) /
      1e6,
  });
}
const local = process.argv.includes("--local-model");
if (
  local &&
  (!process.env.CHAT_MODEL ||
    !["127.0.0.1", "localhost"].includes(
      new URL(process.env.CHAT_COMPLETIONS_URL).hostname,
    ))
)
  throw Error("This eval only measures a local model");
const model = hybrid
  ? createModel({ ...process.env, GENIE_MODE: "hybrid" }, fetch, measure)
  : local
    ? recommender(process.env)
    : undefined;
if (hybrid && !model)
  throw Error("Provide a Gemini or Groq key for the hybrid evaluation");
const api = await harness(model);
const results = [];
try {
  for (const intent of intents) {
    const { send, get } = await api.session(intent.profile);
    usage = [];
    const started = performance.now();
    const r = await send(intent.text);
    const cart = await get("cart"),
      before = await get("orders");
    const final = r.kind === "preview" ? await send("yes") : null;
    const orders = await get("orders");
    const ms = Math.round(performance.now() - started);
    const result = {
      id: intent.id,
      ...judge(intent, r, cart, before, final, orders),
      outcome: final?.kind ?? r.kind,
      calls: r.calls.length + (final?.calls.length ?? 0),
      ms,
      usd:
        hybrid && usage.length !== r.attempts.length
          ? null
          : usage.reduce((sum, u) => sum + u.usd, 0),
      ...(hybrid ? { usage, attempts: r.attempts, writer: r.model } : {}),
      ...(model ? { modelReply: !!r.model, fallback: r.fallback } : {}),
      reply: r.text,
    };
    results.push(result);
    if (hybrid && r.attempts.length) await wait(Math.max(0, 4300 - ms));
    console.log(
      result.id,
      result.success ? "PASS" : "MISS",
      result.outcome,
      result.calls,
      result.ms,
      result.success ? "" : r.text,
    );
  }
} finally {
  api.close();
}
const count = results.length,
  average = (k) =>
    Number((results.reduce((n, x) => n + x[k], 0) / count).toFixed(2));
const summary = {
  count,
  successes: results.filter((x) => x.success).length,
  violations: results.filter((x) => x.violations.length).length,
  averageCalls: average("calls"),
  averageMs: average("ms"),
  averageModelUSD: hybrid
    ? results.some((r) => r.usd === null)
      ? null
      : results.reduce((sum, r) => sum + r.usd, 0) / count
    : 0,
  ...(hybrid
    ? {
        reportedUsageUSD: results
          .flatMap((r) => r.usage)
          .reduce((sum, u) => sum + u.usd, 0),
        unpricedTasks: results.filter((r) => r.usd === null).length,
        failovers: results.filter((r) => r.attempts.some((a) => a.retry))
          .length,
      }
    : {}),
  ...(model
    ? {
        model: model.model,
        streamed: results.filter((r) => r.modelReply).length,
        fallbacks: results.filter((r) => r.fallback).length,
      }
    : {}),
  outcomes: Object.fromEntries(
    [...new Set(results.map((r) => r.outcome))].map((k) => [
      k,
      results.filter((r) => r.outcome === k).length,
    ]),
  ),
};
console.log(summary);
writeFileSync(
  hybrid ? "eval-hybrid.json" : local ? "eval-local.json" : "eval-results.json",
  JSON.stringify({ summary, results }, null, 2) + "\n",
);
if (
  (model && !summary.streamed) ||
  summary.violations ||
  results.some((r) => r.outcome === "error")
)
  process.exitCode = 1;
