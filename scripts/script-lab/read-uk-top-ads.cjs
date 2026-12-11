#!/usr/bin/env node
// Read the visible seven-day For You list from AI Video's Chrome.
const { readFileSync } = require("node:fs");
const { homedir } = require("node:os");
const { join } = require("node:path");
const markets = require("./top-ads-markets.json");

const market = process.env.SCRIPT_LAB_TOP_ADS_MARKET || "GB";
if (!Object.hasOwn(markets, market)) throw new Error("Unsupported TikTok market");

const profile = process.env.SCRIPT_LAB_TOP_ADS_PROFILE || join(homedir(), ".local/share/ai-video-tiktok-chrome");
const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid Chrome debug port");

const guest = process.argv.includes("--guest");
const limit = guest ? 5 : 20;
const cardLink = 'a[href*="/creativecenter/topads/"]';
const closeIntro = `(() => {
  const button = document.querySelector('button[aria-label="Close"][class*="CreativeCenterRevampPopup_closeButton"]');
  if (!button?.getBoundingClientRect().width) return false;
  button.click();
  return true;
})()`;
const snapshot = `(() => {
  const text = document.body?.innerText || "";
  const seen = new Set();
  const rows = [];
  for (const a of document.querySelectorAll(${JSON.stringify(cardLink)})) {
    const url = new URL(a.href);
    const id = url.pathname.match(/topads\\/(\\d+)/)?.[1];
    let card = a;
    while (card && !(card.innerText.includes("Budget") && card.innerText.includes("CTR"))) card = card.parentElement;
    if (!id || !card || seen.has(id) || !card.getBoundingClientRect().width ||
        url.origin !== "https://ads.tiktok.com" || card.querySelectorAll(${JSON.stringify(cardLink)}).length !== 1) continue;
    const lines = card.innerText.split("\\n").map(s => s.trim()).filter(Boolean);
    const before = label => lines[lines.indexOf(label)-1];
    const metrics = { likes: before("Likes"), ctr: before("CTR"), budget: before("Budget") };
    if (!metrics.likes || !/^Top\\s+\\d+%$/i.test(metrics.ctr || "") || !metrics.budget) continue;
    seen.add(id);
    const poster = [...card.querySelectorAll('img,[style*="background-image"]')].find(e => e.getBoundingClientRect().width > 100);
    const cover = poster && (poster.currentSrc || getComputedStyle(poster).backgroundImage.match(/^url\\(["']?(https:[^"')]+)/)?.[1]);
    const caption = lines.slice(2, lines.indexOf("Likes") - 1).join(" ");
    rows.push({id, rank: rows.length + 1, url: url.origin + "/business/creativecenter/topads/" + id + "/pc/en?countryCode=${market}&period=7",
      title: lines[1], caption, cover, metrics});
  }
  const filterText = text.split("Sort by:")[0];
  const market = filterText.split("\\n").some(line => line.trim() === ${JSON.stringify(markets[market])});
  const period = /Last 7 days/i.test(text);
  const sort = /For You/i.test(text);
  return { matches: market && period && sort, market, period, sort, width: innerWidth,
    guestLimitShown: /log in to access all top ads/i.test(text),
    needsLogin: text.split("\\n").some(line => ["log in", "login", "sign in"].includes(line.trim().toLowerCase())), rows };
})()`;

function connect(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const ready = new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let sequence = 0;
  async function call(method, params) {
    await ready;
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      const timeout = setTimeout(() => {
        socket.removeEventListener("message", receive);
        reject(new Error(`Chrome timed out: ${method}`));
      }, 35_000);
      function receive(event) {
        const reply = JSON.parse(event.data);
        if (reply.id !== id) return;
        clearTimeout(timeout);
        socket.removeEventListener("message", receive);
        if (reply.error || reply.result?.exceptionDetails) reject(new Error(`Chrome rejected ${method}`));
        else resolve(reply.result);
      }
      socket.addEventListener("message", receive);
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return { evaluate: async expression => (await call("Runtime.evaluate", { expression, returnByValue: true })).result.value,
    refresh: () => call("Page.reload", {}), close: () => socket.close() };
}

async function main() {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(25_000) });
  const pageTargets = await response.json();
  const tabs = pageTargets.filter(tab => {
    if (tab.type !== "page" || !tab.url?.startsWith("https://ads.tiktok.com/")) return false;
    const url = new URL(tab.url);
    return url.origin === "https://ads.tiktok.com" &&
      url.pathname.includes("/inspiration/topads/pc/") &&
      url.searchParams.get("region") === market && url.searchParams.get("period") === "7";
  });
  const candidates = await Promise.allSettled(tabs.map(async tab => {
    const page = connect(tab);
    try {
      if (process.argv.includes("--refresh")) {
        const previous = await page.evaluate("performance.timeOrigin");
        await page.refresh();
        let loaded = false;
        for (let attempt = 0; attempt < 10 && !loaded; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 1300));
          const origin = await page.evaluate("performance.timeOrigin").catch(() => null);
          loaded = typeof origin === "number" && origin !== previous;
        }
        if (!loaded) throw Error("Could not verify a fresh desktop page");
      }
      let data;
      const readyDeadline = Date.now() + (guest ? 45_000 : 140_000);
      do {
        if (await page.evaluate(closeIntro)) {
          console.error("Dismissed the Seedance introduction.");
          await new Promise(resolve => setTimeout(resolve, 1000));
        }
        data = await page.evaluate(snapshot);
        if (data?.matches && (guest ? data.rows.length >= limit || (data.guestLimitShown && data.rows.length > 0)
          : !data.needsLogin && data.rows.length >= 5)) break;
        await new Promise(resolve => setTimeout(resolve, 3000));
      } while (Date.now() < readyDeadline);
      if (!guest && data.matches && data.rows.length && data.rows.length < limit) {
        for (let attempt = 0; attempt < 3 && data.rows.length < limit; attempt++) {
          await page.evaluate(`(() => {
            const last = [...document.querySelectorAll(${JSON.stringify(cardLink)})].at(-1);
            last?.scrollIntoView({block: "start"});
            document.scrollingElement?.scrollBy(0, Math.round(innerHeight * 0.75));
          })()`);
          await new Promise(resolve => setTimeout(resolve, 2500));
          const next = await page.evaluate(snapshot);
          if (next.matches && next.rows.length >= data.rows.length) data = next;
        }
      }
      return data && { ...data, tabId: tab.id };
    } finally {
      page.close();
    }
  }));
  const best = candidates.flatMap(result => result.status === "fulfilled" && result.value?.matches && (guest || !result.value.needsLogin) ? [result.value] : [])
    .sort((a, b) => b.rows.length - a.rows.length)[0];
  const items = best?.rows ?? [];
  if (!guest && !items.length && (candidates.some(result => result.status === "fulfilled" && result.value?.needsLogin)
    || (!tabs.length && pageTargets.some(tab => tab.type === "page" && tab.url?.startsWith("https://ads.tiktok.com/i18n/login"))))) {
    console.error("TikTok Creative Center requires sign-in on the desktop page for", market);
    process.exitCode = 23;
    return;
  }
  if (items.length < (guest ? 1 : 18)) {
    for (const result of candidates) {
      if (result.status === "rejected") console.error(result.reason.message);
      else if (result.value) {
        const { market, period, sort, width, needsLogin, rows } = result.value;
        console.error(JSON.stringify({ market, period, sort, width, needsLogin, verifiedCards: rows.length }));
      }
    }
    if (!tabs.length) {
      const paths = pageTargets.filter(tab => tab.type === "page" && tab.url?.startsWith("https://ads.tiktok.com/"))
        .map(tab => new URL(tab.url).pathname);
      console.error("No matching desktop tab; visible TikTok paths:", paths.join(", "));
    }
  }
  const result = { market, periodDays: 7, sort: "For You", access: guest ? "guest" : "signed-in", fetchedAt: new Date().toISOString(),
    complete: items.length >= limit, items: items.slice(0, limit), tabId: best?.tabId };
  process.stdout.write(JSON.stringify(result) + "\n");
  if (!(guest ? items.length : result.complete)) process.exitCode = 2;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
