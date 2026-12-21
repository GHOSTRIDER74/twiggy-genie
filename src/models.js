import { recommender } from "./recommender.js";

// Bind each key to one fixed service. Local mode has no network path to a cloud provider.
export function createModel(env, transport = fetch, onUsage) {
  const mode =
    env.GENIE_MODE ||
    (env.GEMINI_API_KEY || env.GROQ_API_KEY ? "hybrid" : "custom");
  if (mode === "off") return;
  if (mode === "custom") return recommender(env, transport);
  if (mode === "local") {
    return recommender(
      {
        CHAT_COMPLETIONS_URL: "http://127.0.0.1:11434/v1/chat/completions",
        CHAT_MODEL: env.QWEN_MODEL || "qwen3:4b-instruct",
      },
      transport,
    );
  }
  if (mode !== "hybrid") throw Error("Unknown GENIE_MODE");
  if (
    /^(gsk_|xai-)/.test(env.GEMINI_API_KEY?.trim()) ||
    /^(AIza|AQ\.|xai-)/.test(env.GROQ_API_KEY?.trim())
  ) {
    throw Error("Check the provider assigned to each Genie API key");
  }
  const providers = [];
  function add(key, url, model, options) {
    if (!key?.trim()) return;
    providers.push(
      recommender(
        {
          CHAT_API_KEY: key.trim(),
          CHAT_MODEL: model,
          CHAT_COMPLETIONS_URL: url,
        },
        transport,
        { ...options, onUsage },
      ),
    );
  }
  add(
    env.GEMINI_API_KEY,
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    env.GEMINI_MODEL || "gemini-3.5-flash-lite",
    { timeout: 7000 },
  );
  add(
    env.GROQ_API_KEY,
    "https://api.groq.com/openai/v1/chat/completions",
    env.GROQ_MODEL || "openai/gpt-oss-120b",
    { timeout: 6500, lowReasoning: true },
  );
  if (!providers.length) return;

  // Retry inference only. Explicit abstention is a valid answer.
  async function run(opts, invoke) {
    for (const provider of providers) {
      opts.signal?.throwIfAborted();
      opts.onAttempt?.(provider.model);
      try {
        return await invoke(provider);
      } catch {
        opts.signal?.throwIfAborted();
      }
    }
    throw Error("Model unavailable");
  }
  const match = async (text, opts = {}) => {
    try {
      return await run(opts, (p) => p.match(text, opts));
    } catch {
      opts.signal?.throwIfAborted();
      return undefined;
    }
  };
  match.model = providers[0].model;
  match.stream = (opts) => run(opts, (p) => p.stream(opts));
  return match;
}
