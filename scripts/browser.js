import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { appFor } from "../src/app.js";
import { store } from "../src/store.js";
import { mount } from "../src/chat.js";
const db = store(":memory:");
const googleMock = {
  clientId: "mock-web.apps.googleusercontent.com",
  async verify(credential) {
    const { nonce } = JSON.parse(credential);
    return {
      nonce,
      aud: this.clientId,
      iss: "https://accounts.google.com",
      email_verified: true,
      email: "mockgoogle@example.org",
      sub: "browser-google-id",
      exp: Math.floor(Date.now() / 1000) + 600,
    };
  },
};
const server = appFor(db, mount, googleMock).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
let browser;
try {
  mkdirSync(".tmp", { recursive: true });
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL ?? "chrome",
    headless: true,
  });
  const page = await browser.newPage({
    viewport: { width: 1400, height: 900 },
  });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await page.route("https://accounts.google.com/gsi/client", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `let config;window.google={accounts:{id:{
      initialize(o){config=o},
      renderButton(node){
        const button=document.createElement('button')
        button.id='mock-google'
        button.textContent='Sign in with test identity'
        button.onclick=()=>config.callback({credential:JSON.stringify({nonce:config.nonce})})
        node.append(button)
      }
    }}}`,
    }),
  );
  await page.goto("http://127.0.0.1:" + server.address().port);
  const snap = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.screenshot({ path: ".tmp/" + name + ".png" });
  };
  // Nothing opens before sign-in, and no account exists yet.
  await page.waitForSelector("#mock-google");
  assert.equal(await page.isVisible("main"), false);
  assert.equal(db.get("SELECT count(*) AS n FROM users").n, 0);
  await snap("gate");
  await page.click("#gateGuest");
  // Every answer starts empty, and an unanswered allergy question blocks entry.
  assert.equal(await page.locator("#gate :checked:not(option)").count(), 0);
  assert.equal(await page.inputValue("#gate [name=city]"), "");
  assert.equal(await page.locator("#gate [name=budget]").count(), 0);
  await snap("setup");
  await page.selectOption("[name=city]", "Bengaluru");
  await page.check("[value=veg]");
  await page.click("#gate [type=submit]");
  await page.waitForSelector('.gate-error:text("Choose your allergies")');
  await page.check("[value=soy]");
  await page.check("[name=none]");
  assert.equal(await page.isChecked("[value=soy]"), false);
  await page.setViewportSize({ width: 390, height: 844 });
  await snap("setup-phone");
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.click("#gate [type=submit]");
  await page.waitForSelector("#plates");
  assert.equal(await page.textContent("#budget strong"), "No limit");
  assert.equal(await page.textContent("#tags"), "Vegetarian");
  await snap("desktop");
  await page.setViewportSize({ width: 390, height: 844 });
  await snap("phone");
  await page.click("#openCart");
  await page.click("#side [data-profile]");
  await page.fill("[name=budget]", "1000");
  await page.check("[value=peanut]");
  await page.click("dialog button[type=submit]");
  await page.waitForSelector("dialog", { state: "hidden" });
  await page.click("#closeCart");
  await page.click(".cards button");
  await page.waitForSelector(".reply .primary");
  await page.setViewportSize({ width: 1366, height: 768 });
  const openCart = async () => {
    if (!(await page.isVisible("#side"))) await page.click("#openCart");
  };
  await openCart();
  await page.click('[data-step="1"]');
  await page.waitForSelector('#count:text("2")');
  await page.waitForSelector(".reply .primary");
  await page.click("details summary");
  await snap("review");
  await page.click(".reply .primary");
  await page.waitForSelector("#tracking .track");
  await page.click("#tracking button");
  await page.waitForSelector('#tracking :text("Cancelled")');
  const signOut = async () => {
    await page.click("#account");
    await page.click("#logout");
    await page.waitForSelector("#mock-google");
  };
  const credentials = async () => {
    await page.fill("[name=email]", "browser@example.com");
    await page.fill("[name=password]", "test-password-1234");
    await page.click("#gate [type=submit]");
  };
  const questions = async () => {
    await page.fill("#gate [name=name]", "Asha Rao");
    await page.fill("#gate [name=address]", "12 Demo Street");
    await page.selectOption("#gate [name=city]", "Bengaluru");
    await page.check("#gate [value=veg]");
    await page.check("#gate [name=none]");
    await page.click("#gate [type=submit]");
  };
  await signOut();
  await page.setViewportSize({ width: 390, height: 844 });
  await snap("gate-phone");
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.click("#gateSwitch");
  await credentials();
  await page.waitForSelector("#gate [name=address]");
  await snap("signup");
  await questions();
  await page.waitForSelector('#account :text("Asha")');
  await signOut();
  // A returning user goes straight in.
  await credentials();
  await page.waitForSelector('#account :text("Asha")');
  await signOut();
  // A first Google sign-in still answers the questions, even after a reload.
  await page.click("#mock-google");
  await page.waitForSelector("#gate [name=city]");
  await page.reload();
  await questions();
  await page.waitForSelector('#account :text("Asha")');
  assert.equal(await page.evaluate(() => sessionStorage.token), undefined);
  assert.equal(db.get("SELECT count(*) AS n FROM google_identities").n, 1);
  await page.fill("#input", "Remember I prefer mild South Indian food");
  await page.press("#input", "Enter");
  await page.waitForSelector(
    '.reply:last-child:not(.generating) .receipt:text("remember mild")',
  );
  await page.click("#reset");
  await openCart();
  await page.click(".prefs [data-prompt]");
  await page.waitForSelector(
    '.reply:last-child:not(.generating) .receipt:text("South Indian")',
  );
  await page.click('.reply:last-child [data-prompt="Forget my preferences"]');
  await page.waitForSelector(
    '.reply:last-child:not(.generating) .receipt:text("cleared")',
  );
  await page.reload();
  await openCart();
  await page.click(".prefs [data-prompt]");
  await page.waitForSelector(
    '.reply:last-child:not(.generating) .receipt:text("no saved tastes")',
  );
  assert.deepEqual(errors, []);
  console.log("Browser smoke passed");
} finally {
  await browser?.close();
  server.close();
  db.close();
}
