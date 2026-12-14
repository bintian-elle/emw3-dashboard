import "server-only";
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { queryScriptLabFor, type ScriptLabVisibility } from "./script-lab-store";

export const personaWebhookAdmin = "bintian.feng@elle-media.com";
const ellie = "ellie-brooks";

function legacyUrls(): Record<string, unknown> {
  try {
    const urls = JSON.parse(process.env.GROK_BOT_WEBHOOK_URLS?.trim() || "{}");
    if (!urls || typeof urls !== "object" || Array.isArray(urls)) throw new Error();
    return urls;
  } catch {
    throw new Error("grok_not_configured");
  }
}

function legacyAddress(id?: string) {
  const urls = legacyUrls();
  if (id && id !== ellie) return "";
  const address = id ? urls[ellie] : urls.default || urls[ellie];
  return typeof address === "string" && address.trim() ? address.trim() : process.env.GROK_BOT_WEBHOOK_URL?.trim() || "";
}

function webhookUrl(address: string, managed: boolean) {
  const url = new URL(address);
  const local = process.env.NODE_ENV === "development" && url.protocol === "http:" && url.hostname === "127.0.0.1";
  if ((url.protocol !== "https:" && !local) || url.username || url.password || url.hash) throw new Error("invalid_webhook_url");
  if (managed && !local) {
    const hosts = new Set(["api.cursor.com", "api2.cursor.sh", ...(process.env.SCRIPT_LAB_GROK_WEBHOOK_HOSTS || "").split(",").map(host => host.trim().toLowerCase())]);
    for (const address of Object.values(legacyUrls()).concat(process.env.GROK_BOT_WEBHOOK_URL)) {
      if (typeof address !== "string") continue;
      try { hosts.add(new URL(address).hostname); } catch { /* Ignore malformed legacy entries. */ }
    }
    if (url.port || !hosts.has(url.hostname)) throw new Error("invalid_webhook_url");
  }
  return url;
}

function encryptionKey() {
  const secret = (process.env.SCRIPT_LAB_GROK_CREDENTIAL_SECRET || process.env.AUTH_SECRET || process.env.GOOGLE_LOGIN_AUTH_SECRET)?.trim();
  if (!secret || secret.length < 32) throw new Error("credential_storage_unavailable");
  return createHmac("sha256", secret).update("script-lab/persona-webhook/v1").digest();
}

function seal(id: string, pair: { url: string; key: string }) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(id));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(pair)), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

function open(id: string, value: string): { url: string; key: string } {
  const data = Buffer.from(value, "base64");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), data.subarray(0, 12));
  decipher.setAAD(Buffer.from(id));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString());
}

export async function resolvePersonaWebhook(id: string | undefined, visibility: ScriptLabVisibility) {
  if (!id || id === ellie) {
    const address = legacyAddress(id);
    const key = process.env.GROK_BOT_WEBHOOK_KEY?.trim();
    if (address && key) {
      try { return { url: webhookUrl(address, false), key }; } catch { throw new Error("grok_not_configured"); }
    }
    if (!id) throw new Error("grok_not_configured");
  }
  const [row] = await queryScriptLabFor<{ credentials: string }>(visibility,
    "SELECT credentials FROM script_lab.persona_webhooks WHERE persona_id = $1", [id]);
  if (!row) throw new Error("persona_webhook_not_configured");
  try {
    const pair = open(id, row.credentials);
    return { url: webhookUrl(pair.url, true), key: pair.key };
  } catch {
    throw new Error("grok_not_configured");
  }
}

export async function personaWebhookStatus(id: string) {
  if (id === ellie && legacyAddress(id) && process.env.GROK_BOT_WEBHOOK_KEY?.trim()) return "environment";
  const [row] = await queryScriptLabFor<{ configured: boolean }>("internal",
    "SELECT EXISTS (SELECT 1 FROM script_lab.persona_webhooks WHERE persona_id = $1) AS configured", [id]);
  return row?.configured ? "configured" : "missing";
}

export async function savePersonaWebhook(id: string, address: string, key: string, actor: string) {
  if (id === ellie && legacyAddress(id) && process.env.GROK_BOT_WEBHOOK_KEY?.trim()) return "environment";
  let url: URL;
  try { url = webhookUrl(address, true); } catch { return "invalid_webhook_url"; }
  if (!/^[\x21-\x7e]{1,2048}$/.test(key)) return "invalid_webhook_key";
  const [row] = await queryScriptLabFor<{ configured: string }>("internal", `
    INSERT INTO script_lab.persona_webhooks (persona_id, credentials, updated_by)
    SELECT id, $2, $3 FROM script_lab.persona_examples WHERE id = $1
    ON CONFLICT (persona_id) DO UPDATE SET credentials = excluded.credentials,
      updated_by = excluded.updated_by, updated_at = NOW()
    RETURNING persona_id AS configured
  `, [id, seal(id, { url: url.href, key }), actor]);
  return row ? "configured" : "persona_not_found";
}
