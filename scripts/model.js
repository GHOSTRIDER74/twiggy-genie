import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { existsSync } from "node:fs";
// Reuse the project-local Ollama cache if present, or the user's normal Ollama library.
const env = {
  ...process.env,
  OLLAMA_HOST: "127.0.0.1:11434",
  OLLAMA_NO_CLOUD: "1",
  OLLAMA_CONTEXT_LENGTH: "4096",
};
if (existsSync(".tmp/models")) env.OLLAMA_MODELS = resolve(".tmp/models");
const service = spawn("ollama", ["serve"], {
  env,
  stdio: "inherit",
  windowsHide: true,
});
service.on("error", () => {
  console.error("Install Ollama and ensure ollama is on PATH.");
  process.exitCode = 1;
});
service.on("exit", (code) => {
  process.exitCode = code ?? 0;
});
