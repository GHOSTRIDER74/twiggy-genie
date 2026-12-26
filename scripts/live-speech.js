import { speechService } from "../src/speech.js";

// Asks the real service for one line. Uses one request of the daily allowance.
const speak = speechService(process.env);
if (!speak) throw Error("Set GEMINI_API_KEY and GENIE_MODE=hybrid");
const start = performance.now();
const clip = await speak("One Masala Dosa for 272 rupees. Shall I place it?");
if (!clip) throw Error("No voice came back. Check the daily limit.");
const firstSound = Math.round(performance.now() - start);
let bytes = 0;
for await (const part of clip.audio) bytes += part.length;
console.log({
  model: clip.model,
  seconds: +(bytes / 48000).toFixed(1),
  firstSoundMs: firstSound,
  allMs: Math.round(performance.now() - start),
});
