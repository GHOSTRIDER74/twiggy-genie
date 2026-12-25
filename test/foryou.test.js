import { test } from "node:test";
import assert from "node:assert/strict";
import { harness } from "../scripts/harness.js";
import {
  conditions,
  readWeather,
  weatherRequest,
  weatherService,
} from "../src/weather.js";

const profile = {
  city: "Bengaluru",
  diet: "veg",
  budget: null,
  allergens: ["dairy"],
};
const current = (over = {}) => ({
  temperature_2m: 33.4,
  apparent_temperature: 36,
  precipitation: 0,
  weather_code: 1,
  ...over,
});
test("forecasts become one of four plain conditions", () => {
  assert.deepEqual(readWeather(current()), {
    temp: 33,
    kind: "hot",
    sky: "some cloud",
  });
  assert.equal(readWeather(current({ weather_code: 63 })).kind, "rain");
  assert.equal(readWeather(current({ apparent_temperature: 15 })).kind, "cool");
  assert.equal(readWeather(current({ apparent_temperature: 25 })).kind, "mild");
  assert.equal(readWeather({}), undefined);
});
test("the forecast is cached, sends only a city centre and may fail", async () => {
  let now = 0;
  const urls = [];
  let ok = true;
  const weather = weatherService(
    async (url) => {
      urls.push(url);
      return ok ? Response.json({ current: current() }) : Response.error();
    },
    () => now,
  );
  assert.equal((await weather("Mumbai")).kind, "hot");
  await weather("Mumbai");
  assert.equal(urls.length, 1);
  assert.match(urls[0], /latitude=\d+\.\d\d&longitude=\d+\.\d\d&/);
  now += 1800001;
  ok = false;
  assert.equal(await weather("Mumbai"), undefined);
});
test("weather words are not read as spice or as a dish", () => {
  assert.equal(weatherRequest("something for a hot day"), "hot");
  assert.equal(weatherRequest("it's so hot today"), "hot");
  assert.equal(weatherRequest("something for this weather"), "live");
  assert.equal(weatherRequest("i want hot food"), undefined);
  assert.equal(weatherRequest("i like it hot"), undefined);
});
async function serve(weather) {
  const api = await harness(undefined, (app) => (app.locals.weather = weather));
  return api;
}
test("chat ranks by the live weather and says which weather it used", async (t) => {
  const api = await serve(async () => readWeather(current()));
  t.after(api.close);
  const { send } = await api.session(profile);
  const r = await send("what suits this weather?");
  assert.equal(r.kind, "options", r.text);
  assert.match(r.text, /33°C with some cloud/);
  assert.ok(
    r.options.every((n) => conditions.hot.dishes.test(n)),
    r.text,
  );
  assert.ok(
    r.cards.items.every((d) => d.why && !d.allergens.includes("dairy")),
  );
});
test("without a forecast, weather questions still get an answer", async (t) => {
  const api = await serve(async () => undefined);
  t.after(api.close);
  const { send, get } = await api.session(profile);
  assert.equal((await send("something for this weather")).kind, "options");
  assert.equal((await send("something for a hot day")).kind, "options");
  assert.equal((await get("weather")).weather, null);
});
test("For you obeys the hard limits, then learns from favourites and orders", async (t) => {
  const api = await serve(async () => readWeather(current()));
  t.after(api.close);
  const { send, get } = await api.session(profile);
  const before = await get("for-you");
  assert.equal(before.picks.length, 6);
  for (const d of before.picks) {
    assert.equal(d.veg_type, "veg");
    assert.ok(!d.allergens.includes("dairy"));
  }
  const venue = (await get("explore")).restaurants.find(
    (r) => r.is_open && r.dishes.filter((d) => !d.reason).length > 3,
  );
  const saved = await send("my favourite restaurant is " + venue.name);
  assert.equal(saved.kind, "memory", saved.text);
  const after = await get("for-you");
  assert.deepEqual(
    after.favourites.map((r) => r.id),
    [venue.id],
  );
  assert.equal(after.picks[0].restaurant_id, venue.id);
  assert.match(after.picks[0].why, /favourite/);
  assert.match((await send("what do you remember")).text, /favourite rest/);
  await send("order masala dosa", "o");
  await send("yes", "o");
  assert.equal((await get("for-you")).learned.orders, 1);
  await send("forget my preferences");
  const reset = await get("for-you");
  assert.deepEqual([reset.favourites.length, reset.learned.orders], [0, 0]);
});
