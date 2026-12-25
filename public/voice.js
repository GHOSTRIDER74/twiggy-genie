// Browser speech: dictation into the composer and spoken replies.
const LIMIT = 600;

// Each new phrase follows what is already in the box, so a second take never erases the first.
export function joinSpeech(before, spoken) {
  const next = spoken.trim();
  if (!next) return before;
  const text = before.trimEnd();
  return (text + (text ? " " : "") + next).slice(0, LIMIT);
}

// Receipts are written to be read on screen. Expand the symbols a voice would skip or misread.
export function speakable(text) {
  return (
    text
      .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
      .replace(/[“”"<>]/g, "")
      // Edge's online voices reject markup characters.
      .replace(/\s*&\s*/g, " and ")
      .replace(
        /₹\s?(\d+(?:,\d+)*(?:\.\d+)?)/g,
        (_, n) => n.replaceAll(",", "") + " rupees",
      )
      .replace(/(\d+) × /g, "$1 ")
      .replace(/(\d+)\/5\b/g, "$1 out of 5")
      .replace(/(\d+) min\b/g, "$1 minutes")
      .replace(/^(\d+)\. /gm, "Option $1: ")
      .replace(/ [·—] /g, ", ")
      .split(/\n+|(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => /[\p{L}\p{N}]/u.test(s))
  );
}

// A listener needs less than a reader: what, where, how much, how long, then a
// question. Prices and dishes come from the same verified result as the screen.
const spokenVenue = (name) => name.replace(/ \d+$/, "");
const numbers = ["One", "Two", "Three", "Four", "Five"];
export function spokenReply(e) {
  const notes = e.text.split("\n\n").slice(0, -1).join("\n");
  if (e.cards) {
    const { items, quantity } = e.cards;
    const lead = e.cards.lead?.replace(/\n?Which .*\?$/s, "") ?? "";
    return [
      lead,
      ...items.map(
        (d, i) =>
          `${numbers[i]}: ${d.name.split(" (")[0]} from ${spokenVenue(d.restaurant)}, ₹${d.price * quantity}, ${d.eta_minutes} min.${d.why ? " " + d.why + "." : ""}`,
      ),
      "Which one would you like?",
    ]
      .filter(Boolean)
      .join("\n");
  }
  if (e.kind === "preview" && e.cart?.items.length) {
    const { items, restaurant, total, eta_minutes } = e.cart;
    const place = /Order \d of \d\./.exec(e.text)?.[0] ?? "";
    return [
      notes.replace(/₹\d+ total.*$/gm, ""),
      `${place} ${items.map((d) => d.quantity + " " + d.name.split(" (")[0]).join(" and ")} from ${spokenVenue(restaurant.name)}. ₹${total} in total, about ${eta_minutes} min.`,
      "Shall I place it?",
    ]
      .filter(Boolean)
      .join("\n");
  }
  return e.text;
}

const score = (v) =>
  (/natural|neural|premium|enhanced/i.test(v.name) ? 10 : 0) +
  (/^google/i.test(v.name) ? 5 : 0) +
  (/^en[-_]IN/i.test(v.lang) ? 3 : 0);
// Most natural English voices first, preferring Indian English among equals.
export function rankVoices(voices) {
  return voices
    .filter((v) => /^en\b|^en_/i.test(v.lang))
    .sort((a, b) => score(b) - score(a));
}

const problems = {
  "not-allowed":
    "Microphone access is blocked. Allow it in your browser’s site settings.",
  "service-not-allowed":
    "Dictation is turned off in this browser. Type your order instead.",
  "audio-capture": "No microphone found. Connect one or type your order.",
  "no-speech": "Didn’t catch that. Tap the mic and try again.",
  network: "Dictation needs an internet connection. Type your order instead.",
};

export function dictation({
  input,
  button,
  composer,
  status,
  notice,
  onStart,
}) {
  let active,
    timer,
    before = "",
    base = "",
    from = 0,
    seen = 0,
    // Hands-free turns hand their words over instead of leaving them in the box.
    deliver;
  const idle = button.title;
  function show(on) {
    composer.classList.toggle("listening", on);
    composer.classList.remove("hearing");
    status.hidden = !on;
    button.ariaPressed = String(on);
    button.title = button.ariaLabel = on ? "Stop dictation" : idle;
  }
  function write(text) {
    input.value = text;
    input.style.height = "auto";
    input.style.height = input.scrollHeight + "px";
    input.scrollTop = input.scrollHeight;
  }
  // Stop listening after a pause. The recognizer still returns its final words.
  function pause(ms) {
    clearTimeout(timer);
    timer = setTimeout(() => active?.stop(), ms);
  }
  function drop() {
    clearTimeout(timer);
    const voice = active;
    active = undefined;
    deliver = undefined;
    voice?.abort();
    show(false);
  }
  function start(done, failed) {
    const Recognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition)
      return notice(
        "Dictation isn’t available here. Try Chrome or Edge, or type your order.",
      );
    onStart();
    const voice = new Recognition();
    voice.lang = "en-IN";
    voice.interimResults = true;
    // Android repeats earlier phrases in continuous mode.
    voice.continuous = !/Android/i.test(navigator.userAgent);
    deliver = done;
    if (done) input.value = "";
    before = base = input.value;
    from = seen = 0;
    voice.onresult = (e) => {
      if (active !== voice) return;
      let heard = "";
      for (const result of Array.from(e.results).slice(from))
        heard = joinSpeech(heard, result[0].transcript);
      seen = e.results.length;
      write(joinSpeech(base, heard));
      pause(deliver ? 1800 : 3500);
    };
    voice.onspeechstart = () =>
      active === voice && composer.classList.add("hearing");
    voice.onspeechend = () => composer.classList.remove("hearing");
    voice.onerror = (e) => {
      if (active !== voice || e.error === "aborted") return;
      // Silence is normal between hands-free turns.
      if (deliver && e.error === "no-speech") return;
      deliver = undefined;
      notice(
        problems[e.error] ?? "Dictation stopped. Try again or type instead.",
      );
      failed?.();
    };
    voice.onend = () => {
      if (active !== voice) return;
      clearTimeout(timer);
      active = undefined;
      show(false);
      if (deliver) {
        const finish = deliver;
        deliver = undefined;
        return finish(input.value);
      }
      // Keep the on-screen keyboard closed on touch devices.
      if (!matchMedia("(pointer: coarse)").matches) input.focus();
    };
    active = voice;
    try {
      voice.start();
    } catch {
      active = undefined;
      return notice("Dictation couldn’t start. Try again.");
    }
    show(true);
    pause(10000);
  }
  // Typing during dictation wins over words already heard.
  input.addEventListener("input", () => {
    base = input.value;
    from = seen;
  });
  button.onclick = () => (active ? active.stop() : start());
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !active) return;
    e.preventDefault();
    drop();
    write(before);
  });
  return {
    available: !!(window.SpeechRecognition || window.webkitSpeechRecognition),
    stop: drop,
    listen: start,
    finish: () => active?.stop(),
  };
}

// Shortest sound there is. Playing it inside a tap lets later replies play on iOS.
const hush =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=";
export const OWN = "genie";

// Genie's own voice comes from the server. The device's voices take over when
// it is unavailable, or when the diner picks one of them.
export function speaker(notice, fetchVoice) {
  const synth = window.speechSynthesis;
  const player = new Audio();
  let own = false,
    asked;
  // Chrome loads voices in the background after the first request.
  synth?.getVoices();
  // Chrome can drop the end event of an utterance nobody references.
  let queue = [],
    timer,
    finished;
  const failed = new Set();
  const voices = () => rankVoices(synth?.getVoices() ?? []);
  function voice() {
    const usable = voices().filter((v) => !failed.has(v.voiceURI));
    return usable.find((v) => v.voiceURI === localStorage.voice) ?? usable[0];
  }
  const usesOwn = () => own && localStorage.voiceSource !== "device";
  const rate = () => Number(localStorage.voiceRate) || (usesOwn() ? 1 : 1.2);
  function stop() {
    clearTimeout(timer);
    finished = undefined;
    halt();
  }
  function halt() {
    queue = [];
    asked?.abort();
    asked = undefined;
    player.pause();
    if (!synth) return;
    // An idle cancel can swallow the next speak call in some browsers.
    if (synth?.speaking || synth?.pending) synth.cancel();
  }
  function start(sentences, chosen) {
    let left = sentences.length;
    const current = sentences.map((sentence) => {
      const u = new SpeechSynthesisUtterance(sentence);
      if (chosen) u.voice = chosen;
      u.lang = chosen?.lang ?? "en-IN";
      u.rate = rate();
      u.onstart = () => queue === current && clearTimeout(timer);
      u.onend = () => {
        if (queue !== current) return;
        left--;
        if (left) return watch();
        const done = finished;
        finished = undefined;
        done?.();
      };
      u.onerror = (e) => {
        if (!["interrupted", "canceled"].includes(e.error)) recover();
      };
      return u;
    });
    // Online voices can stay silent without reporting an error.
    function watch() {
      clearTimeout(timer);
      timer = setTimeout(recover, 4000);
    }
    // Finish the reply in a voice installed on this device, then the default.
    function recover() {
      if (queue !== current) return;
      const done = finished;
      stop();
      if (!chosen) {
        notice(
          "Your browser couldn’t play Genie’s voice. Check the sound, then try another voice in Voice settings.",
        );
        // The reply is still on screen, so a hands-free chat carries on.
        return done?.();
      }
      finished = done;
      failed.add(chosen.voiceURI);
      const next = voices().find(
        (v) => v.localService && !failed.has(v.voiceURI),
      );
      notice(
        chosen.name +
          " isn’t responding. Trying " +
          (next?.name ?? "the browser’s default voice") +
          ".",
      );
      later(sentences.slice(-left), next);
    }
    queue = current;
    synth.resume();
    watch();
    current.forEach((u) => synth.speak(u));
  }
  // Give the browser time to finish cancelling before it speaks again.
  function later(sentences, chosen) {
    timer = setTimeout(() => start(sentences, chosen), 250);
  }
  // One request reads the whole reply, so it sounds like one breath.
  async function speakOwn(sentences, done) {
    const request = (asked = new AbortController());
    const current = () => asked === request;
    let link;
    const free = () => link && URL.revokeObjectURL(link);
    try {
      const clip = await fetchVoice(sentences.join(" "), request.signal);
      if (!current()) return;
      if (!clip) throw Error("No voice");
      link = URL.createObjectURL(clip);
      player.src = link;
      player.playbackRate = rate();
      await new Promise((resolve, reject) => {
        player.onended = resolve;
        player.onerror = reject;
        // A pause from elsewhere, such as a headset button, ends the reply.
        player.onpause = () => (player.ended ? undefined : resolve());
        player.play().catch(reject);
      });
      free();
      if (!current()) return;
      asked = undefined;
      done?.();
    } catch {
      free();
      if (!current()) return;
      asked = undefined;
      if (!synth) return done?.();
      finished = done;
      start(sentences, voice());
    }
  }
  return {
    get available() {
      return own || !!synth;
    },
    get own() {
      return own;
    },
    enable(on) {
      own = on;
    },
    // Call from a tap, before the reply is ready.
    unlock() {
      if (!own || asked || !player.paused) return;
      player.src = hush;
      player.play().catch(() => {});
    },
    voices,
    current: () => (usesOwn() ? OWN : voice()?.voiceURI),
    rate,
    stop,
    choose(uri, speed) {
      failed.delete(uri);
      localStorage.voiceSource = uri === OWN ? "app" : "device";
      if (uri !== OWN) localStorage.voice = uri;
      localStorage.voiceRate = speed;
    },
    say(text, done, { device } = {}) {
      const busy = synth?.speaking || synth?.pending;
      stop();
      // Short utterances start sooner and avoid Chrome's cutoff on long ones.
      const sentences = speakable(text);
      if (!sentences.length) return done?.();
      if (usesOwn() && !device) return speakOwn(sentences, done);
      if (!synth) return done?.();
      finished = done;
      if (busy) later(sentences, voice());
      else start(sentences, voice());
    },
  };
}
