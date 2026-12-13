import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const [id, output, platform = "youtube"] = process.argv.slice(2);
const videoUrl = platform === "youtube" && /^[A-Za-z0-9_-]{11}$/.test(id ?? "")
  ? `https://www.youtube.com/watch?v=${id}`
  : platform === "tiktok" && /^\d{15,24}$/.test(id ?? "")
    ? `https://www.tiktok.com/player/v1/${id}?autoplay=1`
    : platform === "instagram" && /^[A-Za-z0-9_-]{5,24}$/.test(id ?? "")
      ? `https://www.instagram.com/p/${id}/embed/`
      : undefined;
if (!videoUrl || !output) throw new Error("Expected original video ID, output directory and supported platform");

const profile = await mkdtemp(join(tmpdir(), "script-lab-youtube-"));
const chrome = spawn("google-chrome", [...(process.env.DISPLAY ? [] : ["--headless"]), "--no-first-run", "--disable-dev-shm-usage",
  "--remote-debugging-port=0", "--window-size=1280,900", "--autoplay-policy=no-user-gesture-required",
  `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const closed = new Promise(resolve => { chrome.once("close", resolve); chrome.once("error", resolve); });
let socket;
let sequence = 0;
const pending = new Map();

function command(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Chrome timeout: ${method}`)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const reply = await command("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  return reply.result.value;
}

async function capture() {
  let port;
  for (let retry = 0; retry < 30 && !port; retry++) {
    const hint = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
    const number = Number(hint.split("\n")[0]);
    if (Number.isInteger(number) && number > 0 && number <= 65535) port = number;
    else await delay(200);
  }
  if (!port) throw new Error("Could not start the video browser");
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
  socket = new WebSocket(tabs.find(tab => tab.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  socket.addEventListener("message", event => {
    const result = JSON.parse(event.data);
    const listener = pending.get(result.id);
    if (!listener) return;
    pending.delete(result.id);
    clearTimeout(listener.timer);
    if (result.error) listener.reject(new Error(result.error.message));
    else listener.resolve(result.result);
  });
  await command("Page.navigate", { url: videoUrl });
  let duration;
  for (let retry = 0; retry < 30 && !duration; retry++) {
    duration = await evaluate(`(() => {
      const video = document.querySelector('video');
      if (!video) return null;
      video.muted = true;
      if (${JSON.stringify(platform)} !== 'youtube' && video.readyState < 2) void video.play().catch(() => undefined);
      if (!video.videoWidth || video.readyState < 2 || !Number.isFinite(video.duration)
        || document.querySelector('.ad-showing')) return null;
      video.pause();
      return video.duration;
    })()`).catch(() => null);
    if (!duration) await delay(750);
  }
  if (!duration || duration > 600) throw new Error("Source video did not play in the EC2 browser");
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
  socket?.close();
  chrome.kill("SIGTERM");
  await Promise.race([closed, delay(2500)]);
  await rm(profile, { recursive: true, force: true, maxRetries: 2 });
}
