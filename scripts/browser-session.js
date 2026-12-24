// Browser suites that don't test sign-in start inside the app with a guest session.
const profile = {
  city: "Bengaluru",
  diet: "veg",
  allergens: [],
  budget: 500,
  address: "City centre",
};
export async function enter(page, base, changes = {}) {
  const res = await page.request.post(base + "/api/auth/guest", {
    headers: { "X-Twiggy-Web": "1" },
    data: { ...profile, ...changes },
  });
  if (!res.ok()) throw Error("Guest session failed: " + res.status());
}
