import { enter } from "./browser-session.js";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { harness } from "./harness.js";

const server = await harness();
let browser;
const errors = [];
try {
  mkdirSync(".tmp", { recursive: true });
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL ?? "chrome",
    headless: true,
  });
  async function windowFor(width) {
    const page = await browser.newPage({
      viewport: { width, height: width > 800 ? 900 : 844 },
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(8500);
    await enter(page, server.base);
    await page.goto(server.base);
    await page.waitForSelector("#exploreTab:enabled");
    return page;
  }
  async function send(p, text, button = false) {
    const n = await p.locator(".reply").count();
    if (button)
      await p.getByRole("button", { name: text, exact: true }).click();
    else {
      await p.fill("#input", text);
      await p.press("#input", "Enter");
    }
    const result = p.locator(".reply:not(.generating)").nth(n);
    await result.waitFor();
    return result.innerText();
  }
  async function capture(p, name) {
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await p.screenshot({
      path: ".tmp/" + name + ".png",
      animations: "disabled",
    });
  }
  const host = await windowFor(1366),
    guest = await windowFor(390);
  await host.click("#side [data-profile]");
  await host.fill('[name="budget"]', "3000");
  await host.click("#dialog button[type=submit]");
  for (const page of [host, guest]) {
    await page.click("#groupButton");
    await page.fill("#venueSearch", "no such restaurant");
    assert.equal(await page.locator("#groupVenue option").count(), 0);
    assert.equal(await page.isDisabled("#groupSetup [type=submit]"), true);
    await page.fill("#venueSearch", "soUTH indian");
    assert.ok((await page.locator("#groupVenue option").count()) > 1);
    await page.fill("#venueSearch", "masala dosa");
    assert.match(await page.innerText("#groupVenue"), /Sweet Corner 85/);
    await page.fill("#venueSearch", "sweet 85");
    assert.equal(await page.inputValue("#groupVenue"), "R085");
    await page.press("#venueSearch", "ArrowDown");
    await capture(page, page === host ? "venue-search" : "venue-mobile");
    await page.click("#closeGroup");
  }
  assert.match(await send(host, "group order"), /restaurant/);
  await send(host, "Sweet Corner 85");
  await send(host, "Akarsh");
  assert.match(await send(host, "Create group", true), /hosting/);
  await host.click('#messages button:has-text("Open group")');
  const link = await host.inputValue("#inviteLink");
  assert.ok(link.startsWith(server.base + "/#join="));
  await host.click("#closeGroup");
  const requests = [];
  guest.on("request", (req) => {
    if (req.url().endsWith("/api/chat")) requests.push(req.postData());
  });
  await send(guest, link);
  await guest.waitForSelector("#groupName");
  assert.ok(
    requests.length && !requests.join().includes(link.split("#join=")[1]),
  );
  await guest.fill("#groupName", "Ria");
  await guest.click("#groupSetup [type=submit]");
  await guest.click('[data-g="chat"]');
  await guest.waitForSelector(
    '#messages .reply:not(.generating):has-text("Guest")',
  );
  await send(guest, "add idli sambar");
  await host.waitForSelector('#groupMini:has-text("Idli Sambar")');
  assert.match(await send(guest, "review group order"), /Only the host/);
  assert.match(await send(host, "add masala dosa"), /681/);
  await host.waitForSelector('#groupMini:has-text("681")');
  await capture(host, "group-chat");
  await capture(guest, "group-chat-mobile");
  await send(host, "Review group order", true);
  await send(guest, "remove idli sambar");
  assert.match(await send(host, "Yes, place order", true), /changed/);
  await host.reload();
  await host.waitForSelector("#chatGroup");
  await send(host, "review group order");
  assert.match(
    await send(host, "Yes, place order", true),
    /Group order placed/,
  );
  assert.equal(await host.textContent("#count"), "0");
  await send(host, "Back to personal", true);
  assert.ok(await host.isHidden("#groupMini"));
  assert.deepEqual(errors, []);
  console.log(
    "Group chat passed: desktop and phone search, creation, private invite handoff, guest edits, stale preview, reload, checkout and returning to personal mode.",
  );
} finally {
  await browser?.close();
  server.close();
}
