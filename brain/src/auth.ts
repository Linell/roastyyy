import { defaultTimezone } from "@toastyyy/contracts";
import { env } from "cloudflare:workers";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";

type Viewer = "owner" | "stranger" | "signed-out";

type VoodooUser = { id: string; timezone: string };

const voodooUserBySession = new Map<string, VoodooUser & { expiresAt: number }>();

async function voodooUser(session: string): Promise<VoodooUser | null> {
  const cached = voodooUserBySession.get(session);
  if (cached && cached.expiresAt > Date.now()) return cached;

  const voodooDown = new HTTPException(503, { message: "Auth server unavailable" });
  const res = await fetch(`${env.VOODOO_URL}/me`, {
    headers: { cookie: `voodoo_session=${session}` },
    signal: AbortSignal.timeout(5000),
  }).catch(() => {
    throw voodooDown;
  });
  if (res.status === 401) return null;
  if (!res.ok) throw voodooDown;

  const { id, timezone } = await res.json<{ id: string; timezone?: string }>();
  const user = { id, timezone: timezone || defaultTimezone };
  voodooUserBySession.set(session, { ...user, expiresAt: Date.now() + 60_000 });
  return user;
}

export async function identify(c: Context): Promise<Viewer> {
  if (env.OWNER_BYPASS === "1") return "owner";
  const session = getCookie(c, "voodoo_session");
  if (!session) return "signed-out";
  const user = await voodooUser(session);
  if (user === null) return "signed-out";
  return user.id === env.OWNER_ID ? "owner" : "stranger";
}

export async function timezoneOf(c: Context): Promise<string> {
  const session = getCookie(c, "voodoo_session");
  if (env.OWNER_BYPASS === "1" || !session) return defaultTimezone;
  return (await voodooUser(session))?.timezone ?? defaultTimezone;
}

export const requireOwner = createMiddleware(async (c, next) => {
  const viewer = await identify(c);
  if (viewer === "signed-out" && c.req.method === "GET") {
    return c.redirect(`${env.VOODOO_URL}/login?next=${encodeURIComponent(c.req.url)}`);
  }
  if (viewer === "signed-out") return c.text("Sign in first", 401);
  if (viewer === "stranger") return c.text("Only the owner can do that", 403);
  await next();
});
