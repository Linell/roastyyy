import { env } from "cloudflare:workers";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";

type Viewer = "owner" | "stranger" | "signed-out";

const voodooIdBySession = new Map<string, { id: string; expiresAt: number }>();

async function voodooId(session: string): Promise<string | null> {
  const cached = voodooIdBySession.get(session);
  if (cached && cached.expiresAt > Date.now()) return cached.id;

  const voodooDown = new HTTPException(503, { message: "Auth server unavailable" });
  const res = await fetch(`${env.VOODOO_URL}/me`, {
    headers: { cookie: `voodoo_session=${session}` },
    signal: AbortSignal.timeout(5000),
  }).catch(() => {
    throw voodooDown;
  });
  if (res.status === 401) return null;
  if (!res.ok) throw voodooDown;

  const { id } = await res.json<{ id: string }>();
  voodooIdBySession.set(session, { id, expiresAt: Date.now() + 60_000 });
  return id;
}

export async function identify(c: Context): Promise<Viewer> {
  if (env.OWNER_BYPASS === "1") return "owner";
  const session = getCookie(c, "voodoo_session");
  if (!session) return "signed-out";
  const id = await voodooId(session);
  if (id === null) return "signed-out";
  return id === env.OWNER_ID ? "owner" : "stranger";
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
