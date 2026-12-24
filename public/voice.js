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
    seen = 0;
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
    voice?.abort();
    show(false);
  }
  function start() {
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
    before = base = input.value;
    from = seen = 0;
    voice.onresult = (e) => {
      if (active !== voice) return;
      let heard = "";
      for (const result of Array.from(e.results).slice(from))
        heard = joinSpeech(heard, result[0].transcript);
      seen = e.results.length;
      write(joinSpeech(base, heard));
      pause(3500);
    };
    voice.onspeechstart = () =>
      active === voice && composer.classList.add("hearing");
    voice.onspeechend = () => composer.classList.remove("hearing");
    voice.onerror = (e) => {
      if (active === voice && e.error !== "aborted")
        notice(
          problems[e.error] ?? "Dictation stopped. Try again or type instead.",
        );
    };
    voice.onend = () => {
      if (active !== voice) return;
      clearTimeout(timer);
      active = undefined;
      show(false);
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
  return { stop: drop };
}

export function speaker(notice) {
  const synth = window.speechSynthesis;
  // Chrome loads voices in the background after the first request.
  synth?.getVoices();
  // Chrome can drop the end event of an utterance nobody references.
  let queue = [],
    timer;
  const failed = new Set();
  const voices = () => rankVoices(synth?.getVoices() ?? []);
  function voice() {
    const usable = voices().filter((v) => !failed.has(v.voiceURI));
    return usable.find((v) => v.voiceURI === localStorage.voice) ?? usable[0];
  }
  const rate = () => Number(localStorage.voiceRate) || 1.2;
  function stop() {
    clearTimeout(timer);
    queue = [];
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
        if (left) watch();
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
      stop();
      if (!chosen)
        return notice(
          "Your browser couldn’t play Genie’s voice. Check the sound, then try another voice in Voice settings.",
        );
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
  return {
    available: !!synth,
    voices,
    voice,
    rate,
    stop,
    choose(uri, speed) {
      failed.delete(uri);
      localStorage.voice = uri;
      localStorage.voiceRate = speed;
    },
    say(text) {
      const busy = synth.speaking || synth.pending;
      stop();
      // Short utterances start sooner and avoid Chrome's cutoff on long ones.
      const sentences = speakable(text);
      if (!sentences.length) return;
      if (busy) later(sentences, voice());
      else start(sentences, voice());
    },
  };
}
