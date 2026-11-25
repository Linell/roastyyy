import { env } from "cloudflare:workers";
import type { McpOAuthStore } from "inngest/experimental";

const IV_BYTES = 12;

let aesKey: Promise<CryptoKey> | undefined;

function key() {
  aesKey ??= crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(env.MCP_TOKEN_KEY), (char) => char.charCodeAt(0)),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
  return aesKey;
}

const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

async function seal(name: string, plaintext: string) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(name) },
    await key(),
    new TextEncoder().encode(plaintext),
  );
  return `${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`;
}

async function open(name: string, stored: string) {
  const [iv, sealed] = stored.split(".").map(fromBase64);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(name) },
    await key(),
    sealed,
  );
  return new TextDecoder().decode(plaintext);
}

async function storedCiphertext(name: string) {
  return env.DB.prepare("SELECT value FROM mcp_oauth WHERE key = ?").bind(name).first<string>("value");
}

export const mcpTokenStore: McpOAuthStore = {
  async get(name) {
    const stored = await storedCiphertext(name);
    return stored === null ? null : open(name, stored);
  },

  async compareAndSet(name, expected, next) {
    const sealed = await seal(name, next);
    if (expected === null) {
      const inserted = await env.DB.prepare(
        "INSERT INTO mcp_oauth (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
      )
        .bind(name, sealed)
        .run();
      return inserted.meta.changes === 1;
    }

    const stored = await storedCiphertext(name);
    if (stored === null || (await open(name, stored)) !== expected) return false;
    const updated = await env.DB.prepare("UPDATE mcp_oauth SET value = ? WHERE key = ? AND value = ?")
      .bind(sealed, name, stored)
      .run();
    return updated.meta.changes === 1;
  },

  async delete(name) {
    await env.DB.prepare("DELETE FROM mcp_oauth WHERE key = ?").bind(name).run();
  },
};
