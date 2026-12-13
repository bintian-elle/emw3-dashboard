import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";

const hash = (value: string) => createHash("sha256").update(value).digest();

export function validGrokCallbackSecret(request: Request) {
  const expected = process.env.SCRIPT_LAB_CALLBACK_SECRET?.trim();
  const supplied = request.headers.get("x-callback-secret");
  return Boolean(expected && supplied && timingSafeEqual(hash(expected), hash(supplied)));
}

export function grokPrivateReply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}
