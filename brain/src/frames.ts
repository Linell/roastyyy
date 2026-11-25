import { env } from "cloudflare:workers";

export const FRAMES_PER_PHOTO = 8;
const UPLOAD_TTL_SECONDS = 5 * 60;
const encoder = new TextEncoder();

export const frameKey = (request_id: string, index: number) => `${request_id}/${index}.jpg`;
export const isFrameKey = (key: string) => /^[0-9a-f-]{36}\/[0-9]+\.jpg$/.test(key);

async function hmacKey() {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(env.FRAME_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

const signedPayload = (key: string, expires: number) => encoder.encode(`PUT ${key} ${expires}`);
const toHex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => new Uint8Array(hex.match(/../g)?.map((byte) => parseInt(byte, 16)) ?? []);

export async function frameUploads(request_id: string) {
  const expires = Math.floor(Date.now() / 1000) + UPLOAD_TTL_SECONDS;
  const signingKey = await hmacKey();
  return Promise.all(
    Array.from({ length: FRAMES_PER_PHOTO }, async (_, index) => {
      const key = frameKey(request_id, index);
      const signature = await crypto.subtle.sign("HMAC", signingKey, signedPayload(key, expires));
      const upload_url = new URL(`/frames/${key}`, env.BRAIN_URL);
      upload_url.searchParams.set("expires", String(expires));
      upload_url.searchParams.set("signature", toHex(signature));
      return { key, upload_url: upload_url.toString() };
    }),
  );
}

export async function uploadAllowed(key: string, expires: string | undefined, signature: string | undefined) {
  const expiresAt = Number(expires);
  if (!signature || !Number.isInteger(expiresAt) || expiresAt < Date.now() / 1000) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(), fromHex(signature), signedPayload(key, expiresAt));
}
