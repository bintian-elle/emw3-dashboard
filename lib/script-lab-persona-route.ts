import { createHash } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { NextResponse, type NextRequest } from "next/server";
import sharp from "sharp";
import { isLocalScriptLabHost, SCRIPT_LAB_COMPANY_ORIGIN } from "@/lib/script-lab-host";
import { isGeneratedPersona, isStructuredPersona, personaUpload } from "@/lib/script-lab-persona";
import { claimPersonaNotification, confirmPersona, finishPersonaNotification, loadPersonaExamples, savePersonaExample } from "@/lib/script-lab-persona-store";
import { getVideoActor } from "@/lib/script-lab-video-actor";

const run = promisify(execFile);
const slackText = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function personaHandlers(visibility: "public" | "internal") {

  const headers = { "Cache-Control": "private, no-store" };
  const active = new Set<string>();
  const remoteWorker = "/home/ubuntu/.local/share/script-lab/portrait-worker/portrait-clone.py";
  const bodyLimit = personaUpload.maxTotalBytes + 64 * 1024;
  const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

  async function personaActor(request: NextRequest) {
    const host = request.headers.get("host") ?? "";
    if (request.headers.get("origin") !== `${isLocalScriptLabHost(host) ? "http" : "https"}://${host}`) return null;
    return getVideoActor(visibility, host);
  }

  async function GET(request: NextRequest) {
    try {
      if (visibility === "internal" && !await getVideoActor(visibility, request.headers.get("host") ?? "")) {
        return reply({ error: "forbidden" }, 403);
      }
      const examples = await loadPersonaExamples(visibility);
      const tag = `"persona-${createHash("sha256").update(JSON.stringify(examples.map(({ id, revision }) => [id, revision]))).digest("hex")}"`;
      const cacheHeaders = { "Cache-Control": "private, no-cache", ETag: tag };
      return request.headers.get("if-none-match") === tag
        ? new NextResponse(null, { status: 304, headers: cacheHeaders })
        : NextResponse.json({ examples }, { headers: cacheHeaders });
    } catch {
      return reply({ error: "unavailable" }, 503);
    }
  }

  async function PATCH(request: NextRequest) {
    if (!await personaActor(request)) return reply({ error: "forbidden" }, 403);
    if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({ error: "invalid_profile" }, 415);
    if (Number(request.headers.get("content-length")) > 512_000) return reply({ error: "invalid_profile" }, 413);
    try {
      const raw = await request.text();
      if (raw.length > 512_000) return reply({ error: "invalid_profile" }, 413);
      const { id, revision, profile } = JSON.parse(raw) ?? {};
      if (typeof id !== "string" || !/^[a-z0-9_-]{1,100}$/i.test(id) ||
        typeof revision !== "string" || !/^[a-f0-9]{32}$/.test(revision) || !isStructuredPersona(profile)) {
        return reply({ error: "invalid_profile" }, 400);
      }
      const record = await savePersonaExample(id, revision, profile, visibility);
      return record ? reply({ record }) : reply({ error: "profile_changed" }, 409);
    } catch (error) {
      return error instanceof SyntaxError ? reply({ error: "invalid_profile" }, 400) : reply({ error: "save_unavailable" }, 503);
    }
  }

  async function imageForm(request: NextRequest, contentType: string) {
    if (!request.body) throw new Error("invalid_images");
    let bytes = 0;
    const limit = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > bodyLimit) throw new Error("images_too_large");
        controller.enqueue(chunk);
      },
    });
    return new Response(request.body.pipeThrough(limit), { headers: { "Content-Type": contentType } }).formData();
  }

  function invokePortrait(input: string, signal: AbortSignal) {
    return new Promise<unknown>((resolve, reject) => {
      const useSsh = process.platform !== "linux";
      const args = useSsh
        ? ["-o", "BatchMode=yes", "-o", "ConnectTimeout=8", "EMW3_ANC_AI", `python3 ${remoteWorker}`]
        : [process.env.SCRIPT_LAB_PORTRAIT_WORKER || remoteWorker];
      const worker = spawn(useSsh ? "ssh" : "python3", args, { signal, timeout: 250_000, stdio: ["pipe", "pipe", "ignore"] });
      let output = "";
      worker.stdout.setEncoding("utf8").on("data", (chunk: string) => {
        output += chunk;
        if (output.length > 120_000) worker.kill();
      });
      worker.on("error", reject);
      worker.stdin.on("error", reject);
      worker.on("close", code => {
        if (code !== 0) return reject(new Error("worker_unavailable"));
        try { resolve(JSON.parse(output)); } catch { reject(new Error("invalid_prompt")); }
      });
      worker.stdin.end(input);
    });
  }

  async function POST(request: NextRequest) {
    const actor = await personaActor(request);
    if (!actor) return reply({ error: "forbidden" }, 403);
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.split(";")[0] === "application/json") {
      if (Number(request.headers.get("content-length")) > 512_000) return reply({ error: "invalid_profile" }, 413);
      try {
        const raw = await request.text();
        if (raw.length > 512_000) return reply({ error: "invalid_profile" }, 413);
        const { id, profile } = JSON.parse(raw) ?? {};
        if (typeof id !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ||
            !isStructuredPersona(profile)) return reply({ error: "invalid_profile" }, 400);
        const confirmation = await confirmPersona(id, profile, actor.email, visibility);
        if (!confirmation) return reply({ error: "profile_changed" }, 409);
        if (confirmation.notified) return reply({ record: confirmation.record, notification: "sent" });
        if (process.env.NODE_ENV !== "production") return reply({ record: confirmation.record, notification: "disabled" });
        const claim = await claimPersonaNotification(id, actor.email, visibility);
        if (!claim) return reply({ record: confirmation.record, notification: "pending" });
        let sent = false;
        try {
          const message = [
            "Script Lab 有新的人设已确认，请配置对应的 Grok Bot。",
            `人设：${slackText(confirmation.record.profile.character.name)}`,
            `人设 ID：${id}`,
            `确认人：${slackText(actor.email)}`,
            `<${SCRIPT_LAB_COMPANY_ORIGIN}/ai-tools/script-lab/persona-generator|打开人设管理，配置 Grok Bot Webhook>`,
          ].join("\n");
          await run("python3", ["scripts/testing-refresh/notify.py", message], {
            timeout: 15_000,
            env: { ...process.env, TESTING_SLACK_USER_ID: process.env.SCRIPT_LAB_PERSONA_SLACK_USER_ID || "U0BN7GWSX0S" },
          });
          sent = true;
        } catch {
          console.error("Script Lab persona Slack notification failed", id);
        }
        await finishPersonaNotification(id, claim, sent, visibility);
        return reply({ record: confirmation.record, notification: sent ? "sent" : "failed" });
      } catch (error) {
        return error instanceof SyntaxError ? reply({ error: "invalid_profile" }, 400) : reply({ error: "save_unavailable" }, 503);
      }
    }
    if (contentType.split(";")[0] !== "multipart/form-data") return reply({ error: "invalid_images" }, 415);
    if (Number(request.headers.get("content-length")) > bodyLimit) return reply({ error: "images_too_large" }, 413);

    if (active.has(actor.email)) return reply({ error: "busy" }, 409);
    active.add(actor.email);

    try {
      const form = await imageForm(request, contentType);
      const images = form.getAll("images");
      if (images.length > personaUpload.maxImages || !images.every((image): image is File =>
        image instanceof File && image.size > 0 && personaUpload.types.includes(image.type))) {
        return reply({ error: "invalid_images" }, 400);
      }
      if (images.some(image => image.size > personaUpload.maxImageBytes) ||
        images.reduce((total, image) => total + image.size, 0) > personaUpload.maxTotalBytes) {
        return reply({ error: "images_too_large" }, 413);
      }
      const notes = form.get("notes") ?? "";
      const language = form.get("language") ?? "en";
      const main = form.get("anchor");
      const anchor = typeof main === "string" && /^\d$/.test(main) ? Number(main) : null;
      if (typeof notes !== "string" || notes.length > personaUpload.maxNotesLength || (language !== "zh" && language !== "en") ||
        (main !== null && (anchor === null || anchor >= images.length))) return reply({ error: "invalid_images" }, 400);
      if (!images.length && !notes.trim()) return reply({ error: "background_required" }, 400);

      let inputs: string[];
      try {
        inputs = [];
        for (const image of images) {
          const data = await sharp(Buffer.from(await image.arrayBuffer()), { limitInputPixels: 28_000_000 })
            .rotate().resize(1800, 1800, { fit: "inside", withoutEnlargement: true })
            .flatten({ background: "#ffffff" }).jpeg({ quality: 84 }).toBuffer();
          inputs.push(data.toString("base64"));
        }
      } catch {
        return reply({ error: "invalid_images" }, 400);
      }
      const result = await invokePortrait(JSON.stringify({ images: inputs, notes, anchor, language }), request.signal);
      if (result && typeof result === "object" && "error" in result && result.error === "no_person") {
        return reply({ error: "no_person" }, 422);
      }
      return isGeneratedPersona(result) ? reply({ result }) : reply({ error: "invalid_prompt" }, 502);
    } catch (error) {
      if (error instanceof Error && error.message === "images_too_large") return reply({ error: "images_too_large" }, 413);
      if (error instanceof TypeError) return reply({ error: "invalid_images" }, 400);
      return reply({ error: "worker_unavailable" }, 503);
    } finally {
      active.delete(actor.email);
    }
  }

  return { GET, PATCH, POST };
}
