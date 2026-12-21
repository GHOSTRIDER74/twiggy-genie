import { dishes } from "./catalog.js";
import { z } from "zod";

// The model can suggest only a known dish family, never an order action or a price.
const names = [...new Set(dishes.map((d) => d.name.split(" (")[0]))];
const selection = z.strictObject({ dish: z.enum([...names, "unsure"]) });
const fn = {
  name: "suggest_dish",
  description:
    "Find a dish family for the requested flavour or meal. Use unsure if unclear.",
  parameters: z.toJSONSchema(selection),
};
export function recommender({
  CHAT_COMPLETIONS_URL: url,
  CHAT_MODEL: model,
  CHAT_API_KEY: key,
}) {
  if (!url || !model) return undefined;
  const target = new URL(url);
  if (
    target.protocol !== "https:" &&
    !["127.0.0.1", "localhost"].includes(target.hostname)
  )
    throw Error("Use HTTPS for remote model endpoints");
  return async (text) => {
    try {
      const r = await fetch(target, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(5500),
        headers: {
          "Content-Type": "application/json",
          ...(key ? { Authorization: "Bearer " + key } : {}),
        },
        body: JSON.stringify({
          model,
          messages: [
            {
              role: "system",
              content:
                "Map the food request to the closest dish on the supplied list. If ambiguous, unavailable or unrelated to food, select unsure. Only suggest, never order.",
            },
            { role: "user", content: text },
          ],
          tools: [{ type: "function", function: fn }],
          tool_choice: { type: "function", function: { name: fn.name } },
        }),
      });
      if (!r.ok) return;
      const data = await r.json();
      const call = data.choices[0].message.tool_calls[0].function;
      if (call.name !== fn.name) return;
      const { dish } = selection.parse(JSON.parse(call.arguments));
      return dish === "unsure" ? undefined : dish.toLowerCase();
    } catch {
      return undefined;
    }
  };
}
