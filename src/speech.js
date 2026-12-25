// Genie's own voice. Text goes to Gemini's speech models with the server's key,
// and the page plays the audio. Every failure returns nothing, so the page can
// fall back to a voice on the device.
const endpoint =
  "https://generativelanguage.googleapis.com/v1beta/interactions";
// Each model has its own small free allowance per day, so they take turns.
const models = [
  "gemini-3.8-flash-lite-tts",
  "gemini-3.8-flash-tts",
  "gemini-3.1-flash-tts-preview",
];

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

  async function ask(model, text, signal) {
    const res = await transport(endpoint, {
      method: "POST",
      redirect: "error",
      signal,
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        model,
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
      await res.body?.cancel();
      // Too many requests can mean a minute or a day. Ten minutes suits both.
      const rest = res.status === 429 ? 600000 : 60000;
      resting.set(model, clock() + rest);
      return;
    }
    const { steps = [] } = await res.json();
    const sound = steps
      .flatMap((step) => step.content ?? [])
      .findLast((part) => part.type === "audio" && part.data);
    const audio = sound && Buffer.from(sound.data, "base64");
    if (audio?.subarray(0, 4).toString() === "RIFF") return audio;
    resting.set(model, clock() + 60000);
  }

  async function create(text) {
    const signal = AbortSignal.timeout(7000);
    for (const model of order) {
      if ((resting.get(model) ?? 0) > clock()) continue;
      try {
        const audio = await ask(model, text, signal);
        if (audio) return { audio, model };
      } catch {
        // A slow or broken model shouldn't delay the next reply as well.
        resting.set(model, clock() + 60000);
        if (signal.aborted) return;
      }
    }
  }
  return async (text) => {
    const known = clips.get(text);
    if (known) {
      clips.delete(text);
      clips.set(text, known);
      return known;
    }
    const clip = create(text);
    clips.set(text, clip);
    if (clips.size > 30) clips.delete(clips.keys().next().value);
    const made = await clip;
    if (!made && clips.get(text) === clip) clips.delete(text);
    return made;
  };
}
