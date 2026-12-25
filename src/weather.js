import { centers } from "./catalog.js";

// Dish-name hints for ranking only. They never widen a safety filter.
export const conditions = {
  hot: {
    name: "Hot-day",
    dishes: /salad|fruit custard|rasmalai|idli|lemon rice|bhel|sprouts/i,
    why: "Light for a hot day",
  },
  rain: {
    name: "Rainy-day",
    dishes: /vada|pav bhaji|manchurian|khichdi|dal makhani|chole|paratha/i,
    why: "Warm for the rain",
  },
  cool: {
    name: "Cool-day",
    dishes: /khichdi|dal makhani|biryani|butter|rogan|gulab jamun|paratha/i,
    why: "Warming on a cool day",
  },
};
function sky(code) {
  if (code >= 95) return "thunderstorms";
  if (code >= 80 && code <= 82) return "showers";
  if (code >= 71 && code <= 86) return "snow";
  if (code >= 61) return "rain";
  if (code >= 51) return "drizzle";
  if (code >= 45) return "fog";
  if (code === 3) return "cloud";
  return code > 0 ? "some cloud" : "clear skies";
}
export function readWeather(current) {
  const temp = Math.round(current.temperature_2m);
  const feels = Math.round(current.apparent_temperature);
  if (!Number.isFinite(temp) || !Number.isFinite(feels)) return;
  const wet = current.precipitation > 0 || current.weather_code >= 51;
  const kind = wet
    ? "rain"
    : feels >= 32
      ? "hot"
      : feels <= 19
        ? "cool"
        : "mild";
  return {
    temp,
    kind,
    sky:
      wet && current.weather_code < 51
        ? "light rain"
        : sky(current.weather_code),
  };
}

// One request per city every half hour. Only a city centre leaves the server,
// never a diner's address. Any failure means no weather, not an error.
export function weatherService(transport = fetch, clock = Date.now) {
  const cache = new Map();
  async function load(city) {
    const { lat, lng } = centers[city];
    try {
      const r = await transport(
        "https://api.open-meteo.com/v1/forecast?" +
          new URLSearchParams({
            latitude: lat.toFixed(2),
            longitude: lng.toFixed(2),
            current:
              "temperature_2m,apparent_temperature,precipitation,weather_code",
          }),
        { signal: AbortSignal.timeout(2000) },
      );
      if (!r.ok) return;
      return readWeather((await r.json()).current);
    } catch {
      return;
    }
  }
  return async (city) => {
    const now = clock();
    const known = cache.get(city);
    if (known && known.until > now) return known.value;
    const value = load(city).then((next) => {
      // Try again sooner after a failure.
      if (!next) entry.until = now + 300000;
      return next;
    });
    const entry = { value, until: now + 1800000 };
    cache.set(city, entry);
    return value;
  };
}

// Weather the diner mentions wins over the forecast.
export function weatherRequest(text) {
  if (
    /\b(?:hot|sunny|humid|scorching) (?:day|afternoon|evening|weather|outside)|\b(?:it.?s|so|too|very|really) (?:hot|humid|sunny)(?: (?:today|outside|out|here|right now))?$|\bheat ?wave|\bgarmi\b/.test(
      text,
    )
  )
    return "hot";
  if (/\b(?:rain(?:y|ing)?|monsoon|drizzl\w+|baarish|barish)\b/.test(text))
    return "rain";
  if (
    /\b(?:cold|chilly|cool|winter) (?:day|evening|night|weather|outside)|\bthand\b/.test(
      text,
    )
  )
    return "cool";
  if (/\bweather\b|\bmausam\b/.test(text)) return "live";
}
