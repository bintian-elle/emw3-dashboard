import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [id, output, platform = "youtube", originalUrl] = process.argv.slice(2);
const instagramPath = originalUrl?.match(/^https:\/\/(?:www\.)?instagram\.com(\/(?:reel|p)\/[A-Za-z0-9_-]+)\/?(?:[?#].*)?$/)?.[1];
const tiktokPath = originalUrl?.match(/^https:\/\/(?:www\.)?tiktok\.com(\/@[\w.-]+\/video\/\d{15,24})\/?(?:[?#].*)?$/)?.[1];
const videoUrl = platform === "youtube" && /^[A-Za-z0-9_-]{11}$/.test(id ?? "")
  ? `https://www.youtube.com/watch?v=${id}`
  : platform === "tiktok" && /^\d{15,24}$/.test(id ?? "")
    ? `https://www.tiktok.com/player/v1/${id}?autoplay=1&description=0`
    : platform === "instagram" && /^[A-Za-z0-9_-]{5,24}$/.test(id ?? "")
      ? `https://www.instagram.com${instagramPath?.split("/").at(-1) === id ? instagramPath : `/p/${id}`}/embed/`
      : undefined;
if (!videoUrl || !output) throw new Error("Expected original video ID, output directory and supported platform");

const profile = await mkdtemp(join(tmpdir(), "script-lab-youtube-"));
const chrome = spawn("google-chrome", [...(process.env.DISPLAY ? [] : ["--headless"]), "--no-first-run", "--disable-dev-shm-usage",
  "--remote-debugging-pipe", "--window-size=1280,900", "--autoplay-policy=no-user-gesture-required",
  `--user-data-dir=${profile}`, "about:blank"], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] });
const closed = new Promise(resolve => { chrome.once("close", resolve); chrome.once("error", resolve); });
let sessionId;
let sequence = 0;
let buffered = "";
const pending = new Map();
const input = chrome.stdio[3];
const outputPipe = chrome.stdio[4];

function failPending(error) {
  for (const listener of pending.values()) {
    clearTimeout(listener.timer);
    listener.reject(error);
  }
  pending.clear();
}

input.on("error", failPending);
outputPipe.on("error", failPending);
chrome.on("error", failPending);
chrome.on("close", () => failPending(new Error("Chrome exited during capture")));
outputPipe.setEncoding("utf8").on("data", chunk => {
  buffered += chunk;
  let boundary;
  while ((boundary = buffered.indexOf("\0")) !== -1) {
    const result = JSON.parse(buffered.slice(0, boundary));
    buffered = buffered.slice(boundary + 1);
    const listener = pending.get(result.id);
    if (!listener) continue;
    pending.delete(result.id);
    clearTimeout(listener.timer);
    if (result.error) listener.reject(new Error(result.error.message));
    else listener.resolve(result.result);
  }
});

function command(method, params = {}, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Chrome timeout: ${method}`)); }, timeout);
    pending.set(id, { resolve, reject, timer });
    input.write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
}

async function evaluate(expression) {
  const reply = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return reply.result.value;
}

async function clickPlayerControl(control) {
  const target = await evaluate(`(() => {
    const mode = ${JSON.stringify(control)};
    const selector = mode === 'dismiss'
      ? 'dialog button,[role="dialog"] button,[aria-modal="true"] button,[role="dialog"] [role="button"],button[aria-label],button[title]'
      : 'button,[role="button"]';
    const button = [...document.querySelectorAll(selector)].find(element => {
      const label = (element.getAttribute('aria-label') || element.getAttribute('title') || element.textContent).trim();
      const bounds = element.getBoundingClientRect();
      const expected = mode === 'dismiss'
        ? /^(close(?: dialog| popup| modal)?|dismiss|not now|maybe later|skip(?: for now)?|关闭|暂不|稍后|跳过)$/i
        : /^(play(?: video)?|播放(?:视频)?)$/i;
      const top = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      return expected.test(label) && bounds.width > 0 && bounds.height > 0 && element.contains(top);
    });
    if (!button) return null;
    const bounds = button.getBoundingClientRect();
    return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  })()`).catch(() => null);
  if (!target) return false;
  await command("Input.dispatchMouseEvent", { ...target, type: "mousePressed", button: "left", clickCount: 1 });
  await command("Input.dispatchMouseEvent", { ...target, type: "mouseReleased", button: "left", clickCount: 1 });
  return true;
}

async function waitForPlayback(url, attempts) {
  const navigation = await command("Page.navigate", { url }, 60000);
  if (navigation.errorText) return null;
  let duration;
  let previousTime;
  let clicked = false;
  for (let retry = 0; retry < attempts && !duration; retry++) {
    if (platform !== "youtube" && retry % 3 === 0) {
      if (await clickPlayerControl("dismiss")) clicked = false;
      else if (!clicked) clicked = await clickPlayerControl("play");
    }
    const state = await evaluate(`(() => {
      const video = document.querySelector('video');
      if (!video) return null;
      video.muted = true;
      if (${JSON.stringify(platform)} !== 'youtube' && video.paused && !video.ended) void video.play().catch(() => undefined);
      if (!video.videoWidth || video.readyState < 2 || !Number.isFinite(video.duration)
        || document.querySelector('.ad-showing')) return null;
      return { duration: video.duration, time: video.currentTime };
    })()`).catch(() => null);
    if (state && previousTime !== undefined && state.time - previousTime > 0.12) duration = state.duration;
    previousTime = state?.time;
    if (!duration) await delay(750);
  }
  return duration;
}

async function capture() {
  const { targetId } = await command("Target.createTarget", { url: "about:blank" }, 60000);
  ({ sessionId } = await command("Target.attachToTarget", { targetId, flatten: true }, 30000));
  const originalPath = platform === "instagram" ? instagramPath : platform === "tiktok" ? tiktokPath : undefined;
  const originalPage = originalPath?.split("/").at(-1) === id
    ? `https://www.${platform}.com${originalPath}/` : undefined;
  const duration = originalPage
    ? await waitForPlayback(originalPage, 28).catch(error => {
      console.error(`Original page: ${error.message}`);
      return null;
    }) || await waitForPlayback(videoUrl, 35)
    : await waitForPlayback(videoUrl, 45);
  if (!duration || duration > 600) throw new Error("Source video did not play in the EC2 browser");
  await evaluate("document.querySelector('video')?.pause()");
  const times = [...new Set([0, .35, .75, 1.35, 2, 3, .15 * duration, .3 * duration,
    .45 * duration, .6 * duration, .75 * duration, .9 * duration, duration - .3]
    .filter(time => time >= 0 && time < duration).map(time => Math.round(time * 100) / 100))].sort((a, b) => a - b);
  const frames = [];
  for (const time of times) {
    const clip = await evaluate(`(async () => {
      const video = document.querySelector('video');
      if (!video || document.querySelector('.ad-showing')) return null;
      video.currentTime = ${time};
      for (let attempt = 0; attempt < 40 && (video.seeking || video.readyState < 2); attempt++)
        await new Promise(resolve => setTimeout(resolve, 80));
      if (video.seeking || video.readyState < 2) return null;
      for (const controls of document.querySelectorAll('.ytp-chrome-top, .ytp-chrome-bottom, .ytp-gradient-top, .ytp-gradient-bottom, .ytp-bezel'))
        controls.style.visibility = 'hidden';
      const box = video.getBoundingClientRect();
      return box.width > 100 && box.height > 60 ? { x: box.x + scrollX, y: box.y + scrollY, width: box.width, height: box.height, scale: 1 } : null;
    })()`);
    if (!clip) continue;
    const { data } = await command("Page.captureScreenshot", { format: "jpeg", quality: 85, clip });
    const file = `frame-${frames.length}.jpg`;
    await writeFile(join(output, file), Buffer.from(data, "base64"));
    frames.push({ time, file });
  }
  if (frames.length < 3) throw new Error("Not enough frames from the original video");
  const title = await evaluate("document.title.replace(/ - YouTube$/, '')");
  return { title, duration, frames };
}

try {
  console.log(JSON.stringify(await capture()));
} finally {
  chrome.kill("SIGTERM");
  await Promise.race([closed, delay(2500)]);
  await rm(profile, { recursive: true, force: true, maxRetries: 2 });
}
