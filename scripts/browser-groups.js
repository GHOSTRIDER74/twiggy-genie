import { enter } from "./browser-session.js";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { harness } from "./harness.js";
const server = await harness();
const errors = [];
let browser;
try {
  mkdirSync(".tmp", { recursive: true });
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL ?? "chrome",
    headless: true,
  });
  const page = async (width) => {
    const p = await browser.newPage({
      viewport: { width, height: width > 800 ? 900 : 844 },
    });
    p.setDefaultTimeout(6500);
    p.on("pageerror", (e) => errors.push(e.message));
    return p;
  };
  const host = await page(1366),
    friend = await page(390);
  const press = async (p, action) => p.click('[data-g="' + action + '"]');
  const shot = async (p, name) => {
    await p.evaluate(() => document.fonts.ready);
    assert.ok(
      await p.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          document.querySelector("#groupDialog").scrollWidth <=
            document.querySelector("#groupDialog").clientWidth + 1,
      ),
    );
    await p.screenshot({
      path: ".tmp/group-" + name + ".png",
      animations: "disabled",
    });
  };
  const fill = async (p, name) => {
    await p.fill("#groupName", name);
    await p.click("#groupSetup button[type=submit]");
    await p.waitForSelector("#gListings");
  };
  const edit = async (p, dish, n) =>
    p
      .locator('#gListings [data-id="' + dish + '"][data-q="' + n + '"]')
      .click();
  const total = async (p, sum) =>
    p.waitForFunction(
      (sum) => document.querySelector(".g-total strong")?.textContent === sum,
      sum,
    );
  await enter(host, server.base);
  await host.goto(server.base);
  await host.click("#location");
  await host.fill('[name="budget"]', "3000");
  await host.fill('[name="address"]', "Private host address");
  await host.click("#dialog button[type=submit]");
  await host.waitForSelector("#dialog", { state: "hidden" });
  await host.click("#groupButton");
  // One click is enough, because a restaurant and a name are already chosen.
  await host.waitForSelector("#groupSetup");
  assert.ok(await host.inputValue("#groupVenue"));
  await host.click("#groupSetup button[type=submit]");
  await host.waitForSelector("#gListings");
  const away = await page(1366);
  const invited = await host.inputValue("#inviteLink");
  await enter(away, server.base, { city: "Mumbai" });
  await away.goto(invited);
  await away.waitForSelector("#groupSetup");
  assert.ok(await away.isDisabled("#groupSetup [type=submit]"));
  // A friend in another city can switch and join without leaving the panel.
  await away.click("[data-g=city]");
  await away.waitForSelector("#groupSetup [type=submit]:enabled");
  assert.equal(await away.textContent("#city"), "Bengaluru");
  await fill(away, "Visitor");
  await away.close();
  await press(host, "leave");
  await host.click("#confirmGroup");
  await host.waitForSelector("#groupDialog", { state: "hidden" });
  await host.click("#groupButton");
  await host.selectOption("#groupVenue", "R085");
  await fill(host, "Akarsh");
  const invite = await host.inputValue("#inviteLink");
  assert.ok(invite.startsWith(server.base + "/#join="));
  // The invitation survives sign-in and the food questions.
  await friend.goto(invite);
  await friend.waitForSelector('#gate:has-text("invited to a group order")');
  await friend.click("#gateGuest");
  await friend.selectOption("#gate [name=city]", "Bengaluru");
  await friend.check("#gate [value=veg]");
  await friend.check("#gate [name=none]");
  await friend.click("#gate [type=submit]");
  await friend.waitForSelector("#groupName");
  assert.equal(new URL(friend.url()).hash, "");
  await press(friend, "profile");
  await friend.check("#dialog input[value=peanut]");
  await friend.check("#dialog input[value=jain]");
  await friend.click("#dialog button[type=submit]");
  await fill(friend, "Ria");
  await host.waitForSelector(".g-member:nth-child(2)");
  assert.equal(await host.locator('[data-id="D2103"]').count(), 0);
  assert.equal(await friend.locator('[data-id="D2101"]').count(), 0);
  await edit(host, "D2101", 1);
  await total(friend, "₹272");
  await edit(friend, "D2102", 1);
  await total(host, "₹681");
  assert.equal(await friend.locator("[data-g=review]").count(), 0);
  assert.ok(
    !(await friend.textContent("#groupDialog")).includes(
      "Private host address",
    ),
  );
  await shot(friend, "mobile");
  await shot(host, "desktop");
  await press(host, "review");
  await host.waitForSelector("[data-g=place]");
  await edit(friend, "D2102", 0);
  await total(host, "₹272");
  await host.waitForSelector("[data-g=place]", { state: "detached" });
  assert.match(await host.innerText("#groupMessage"), /changed/);
  await edit(friend, "D2102", 1);
  await total(host, "₹681");
  await host.reload();
  await host.waitForSelector("#groupButton.joined");
  await host.click("#account");
  await host.waitForSelector('#dialog:has-text("lose access to this group")');
  await host.keyboard.press("Escape");
  await host.click("#groupButton");
  await total(host, "₹681");
  await shot(host, "resumed");
  for (let n = 2; n <= 6; n++) {
    await edit(host, "D2101", n);
    await total(host, "₹" + (n * 272 + 409).toLocaleString("en-IN"));
  }
  await total(friend, "₹2,041");
  await press(host, "review");
  await press(host, "place");
  await host.waitForSelector('button:has-text("Confirm again")');
  assert.equal(await friend.locator("[data-g=place]").count(), 0);
  await press(host, "place");
  await friend.waitForSelector('#gMenu:has-text("Order submitted")');
  await host.waitForSelector('#gMenu:has-text("Order submitted")');
  assert.equal(await host.textContent("#count"), "0");
  // The guest follows it like any other order, outside My group and after it.
  await press(friend, "leave");
  for (const again of [false, true]) {
    if (again) await friend.reload();
    await friend.waitForSelector("#tracking .track .journey");
    assert.match(
      await friend.innerText("#tracking"),
      /Sweet Corner 85 group order/,
    );
    assert.equal(await friend.locator("#tracking button").count(), 0);
    await friend.waitForSelector("#messages .track .journey");
    assert.equal(await friend.locator("#messages .track").count(), 1);
  }
  await friend.goto(invite);
  await friend.waitForSelector('#groupMessage:has-text("no longer active")');
  await host.click("#closeGroup");
  await host.waitForSelector("#tracking .track");
  await host.click("#history");
  await host.waitForSelector("#content .line");
  assert.match(await host.innerText("#content"), /Ria/);
  assert.deepEqual(errors, []);
  console.log(
    "Isolated desktop host and mobile guest passed including live edits, stale review, reload, high-value approval and invite expiry.",
  );
} finally {
  if (errors.length) console.error(errors);
  await browser?.close();
  server.close();
}
