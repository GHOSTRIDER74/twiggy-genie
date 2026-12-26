// Genie's own voice. Text goes to Gemini's speech models with the server's key,
// and the page plays the audio while it is still being made: 24 kHz, 16-bit mono
// samples. Every failure returns nothing, so the page can use a device voice.
const endpoint =
  "https://generativelanguage.googleapis.com/v1beta/interactions";
// Each model has its own small free allowance per day, so they take turns.
const models = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
  "gemini-3.1-flash-tts-preview",
];

// How long a listener waits for the first sound, and for the next piece of it.
const FIRST = 2000;
const NEXT = 5000;

// Keeps every piece, so a repeated line plays from memory, even while the first
// listener is still hearing it.
function tape() {
  const parts = [];
  let state = "open",
    waiting = [];
  const wake = () => {
    waiting.forEach((go) => go());
    waiting = [];
  };
  return {
    add(part) {
      parts.push(part);
      wake();
    },
    end(ok) {
      state = ok ? "ended" : "broken";
      wake();
    },
    async *[Symbol.asyncIterator]() {
      for (let i = 0; ;) {
        if (i < parts.length) yield parts[i++];
        else if (state === "ended") return;
        else if (state === "broken") throw Error("The voice stopped early");
        else await new Promise((go) => waiting.push(go));
      }
    },
  };
}
// Server-sent events carry one JSON object on each data line.
async function* events(body) {
  const decoder = new TextDecoder();
  let rest = "";
  for await (const bytes of body) {
    const lines = (rest + decoder.decode(bytes, { stream: true })).split("\n");
    rest = lines.pop();
    for (const line of lines)
      if (line.startsWith("data:") && !line.includes("[DONE]"))
        yield JSON.parse(line.slice(5));
  }
}

// The street address is never needed to read a reply aloud.
export function withoutAddress(text, address = "") {
  const place = address.trim();
  return place.length > 3 ? text.replaceAll(place, "your address") : text;
}

export function speechService(env, transport = fetch, clock = Date.now) {
  const key = env.GEMINI_API_KEY?.trim();
  const mode = env.GENIE_MODE || "hybrid";
  if (!key || mode !== "hybrid" || env.VOICE === "off") return;
  const order = env.GEMINI_TTS_MODEL ? [env.GEMINI_TTS_MODEL] : models;
  const voice = env.GEMINI_TTS_VOICE || "Sulafat";
  // A model that is out of quota rests before it is tried again.
  const resting = new Map();
  // Repeated lines, such as the greeting, cost one request.
  const clips = new Map();

  const rest = (model, ms) => resting.set(model, clock() + ms);
  const wait = () =>
    Math.max(0, Math.min(...order.map((m) => resting.get(m) ?? 0)) - clock());

  // Resolves with the first sound. The rest of the reply keeps arriving.
  async function ask(model, text, patience, forget) {
    const stop = new AbortController();
    let timer = setTimeout(() => stop.abort(), patience);
    const parts = tape();
    let source;
    try {
      const res = await transport(endpoint, {
        method: "POST",
        redirect: "error",
        signal: stop.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          model,
          stream: true,
          input: [
            {
              type: "user_input",
              content: [
                {
                  type: "text",
                  text,
                  annotations: [
                    { type: "speech_metadata", style: "warm and friendly" },
                  ],
                },
              ],
            },
          ],
          response_format: { type: "audio" },
          generation_config: { speech_config: [{ voice }] },
        }),
      });
      if (!res.ok) {
        // A daily allowance comes back much later than a per-minute one.
        const daily = /per ?day/i.test(await res.text());
        rest(model, res.status !== 429 ? 60000 : daily ? 3600000 : 600000);
        return;
      }
      source = events(res.body);
      const first = await nextSound();
      if (!first) throw Error("No sound");
      parts.add(first);
    } catch {
      // Slowness comes from the service, so one long wait rests every model.
      // Otherwise each of them would delay a reply in turn.
      for (const m of stop.signal.aborted ? order : [model]) rest(m, 300000);
      stop.abort();
      return;
    } finally {
      clearTimeout(timer);
    }
    async function nextSound() {
      for (;;) {
        const { value, done } = await source.next();
        if (done) return;
        if (value.event_type === "error") throw Error("Speech failed");
        if (value.delta?.type === "audio" && value.delta.data)
          return Buffer.from(value.delta.data, "base64");
      }
    }
    async function finish() {
      try {
        for (;;) {
          timer = setTimeout(() => stop.abort(), NEXT);
          const part = await nextSound();
          clearTimeout(timer);
          if (!part) return parts.end(true);
          parts.add(part);
        }
      } catch {
        clearTimeout(timer);
        stop.abort();
        forget();
        parts.end(false);
      }
    }
    finish();
    return { model, audio: parts };
  }

  async function create(text, forget) {
    const until = clock() + FIRST;
    for (const model of order) {
      if ((resting.get(model) ?? 0) > clock()) continue;
      const left = until - clock();
      if (left < 300) return;
      const clip = await ask(model, text, left, forget);
      if (clip) return clip;
    }
  }
  async function speak(text) {
    const known = clips.get(text);
    if (known) {
      clips.delete(text);
      clips.set(text, known);
      return known;
    }
    const forget = () => clips.get(text) === clip && clips.delete(text);
    const clip = create(text, forget);
    clips.set(text, clip);
    if (clips.size > 30) clips.delete(clips.keys().next().value);
    const made = await clip;
    if (!made) forget();
    return made;
  }
  // Milliseconds until a model may be asked again, or 0.
  speak.wait = wait;
  return speak;
}
