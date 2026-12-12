import "server-only";

export class CodexBridgeError extends Error {
  constructor(message: string, public code = "bridge_error") {
    super(message);
    this.name = "CodexBridgeError";
  }
}

export function codexBridgeConfiguration() {
  const baseUrl = process.env.CODEX_BRIDGE_URL?.trim().replace(/\/$/, "");
  const apiKey = process.env.CODEX_BRIDGE_API_KEY?.trim();
  if (!baseUrl || !apiKey) {
    throw new CodexBridgeError("Codex Bridge is not configured on the server.", "bridge_not_configured");
  }
  return { baseUrl, apiKey };
}
