import { speechService } from "../src/speech.js";

// Asks the real service for one line. Uses one request of the daily allowance.
const speak = speechService(process.env);
if (!speak) throw Error("Set GEMINI_API_KEY and GENIE_MODE=hybrid");
const start = performance.now();
const clip = await speak("One Masala Dosa for 272 rupees. Shall I place it?");
if (!clip) throw Error("No voice came back. Check the daily limit.");
console.log({
  model: clip.model,
  seconds: +((clip.audio.length - 44) / 48000).toFixed(1),
  ms: Math.round(performance.now() - start),
});
