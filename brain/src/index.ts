import { approvalGranted, approvalRejected, brewRequestSchema } from "@roastyyy/contracts";
import { env } from "cloudflare:workers";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { mcpCallback } from "inngest/experimental";
import { serve } from "inngest/hono";
import { getSubscriptionToken } from "inngest/realtime";
import { googleClientSecret } from "./agents/coffee-break.ts";
import { identify, requireOwner, timezoneOf } from "./auth.ts";
import { agents, inngest, brewChannel } from "./client.ts";
import { isFrameKey, uploadAllowed } from "./frames.ts";
import { gatherEvidence } from "./functions/gather-evidence.ts";
import { brewCoffee } from "./functions/brew-coffee.ts";
import { coffeeOClock } from "./functions/coffee-o-clock.ts";
import { mcpTokenStore } from "./mcp-token-store.ts";
import { deletePushSubscription, pushSubscriptionSchema, savePushSubscription } from "./push.ts";
import { activeRun, pastRuns, recordOutcome } from "./runs.ts";
import { rightNow, tooSoon, wantCoffee } from "./want-coffee.ts";

const MAX_FRAME_BYTES = 2 * 1024 * 1024;

const app = new Hono();

function requestIdParam(c: Context) {
  const parsed = brewRequestSchema.safeParse({ request_id: c.req.param("request_id") });
  if (!parsed.success) throw new HTTPException(400, { message: "Not a brew request id" });
  return parsed.data.request_id;
}

function frameKeyParam(c: Context) {
  const key = `${c.req.param("request_id")}/${c.req.param("file")}`;
  if (!isFrameKey(key)) throw new HTTPException(404, { message: "No such frame" });
  return key;
}

app.get("/viewer", async (c) => {
  const viewer = await identify(c).catch(() => "signed-out");
  return c.json({ owner: viewer === "owner", vapid_public_key: env.VAPID_PUBLIC_KEY });
});

app.get("/login", requireOwner, (c) => c.redirect("/"));

app.get("/realtime/token", async (c) => {
  const owner = (await identify(c).catch(() => "signed-out")) === "owner";
  const topics: ("progress" | "outcome" | "frame" | "calendar")[] = owner
    ? ["progress", "outcome", "frame", "calendar"]
    : ["progress", "outcome", "frame"];
  const { key, apiBaseUrl } = await getSubscriptionToken(inngest, { channel: brewChannel, topics });
  return c.json({ key, apiBaseUrl, channel: brewChannel.name, topics });
});

app.get("/runs/active", async (c) => c.json(await activeRun()));

app.get("/runs", async (c) => c.json(await pastRuns()));

app.put("/frames/:request_id/:file", async (c) => {
  const key = frameKeyParam(c);
  if (!(await uploadAllowed(key, c.req.query("expires"), c.req.query("signature")))) {
    return c.text("Bad or expired upload signature", 403);
  }
  if (c.req.header("content-type") !== "image/jpeg") return c.text("Frames are JPEGs", 415);
  const jpeg = await c.req.arrayBuffer();
  if (jpeg.byteLength > MAX_FRAME_BYTES) return c.text("Frame too large", 413);

  await env.FRAMES.put(key, jpeg, { httpMetadata: { contentType: "image/jpeg" } });
  await inngest.realtime.publish(brewChannel.frame, {
    request_id: c.req.param("request_id"),
    key,
    url: `/frames/${key}`,
  });
  return c.body(null, 204);
});

app.get("/frames/:request_id/:file", async (c) => {
  const frame = await env.FRAMES.get(frameKeyParam(c));
  if (!frame) return c.text("No such frame", 404);
  return c.body(frame.body, 200, {
    "content-type": "image/jpeg",
    "cache-control": "public, max-age=86400, immutable",
  });
});

app.post("/brew", requireOwner, async (c) => {
  const request_id = await wantCoffee(rightNow, await timezoneOf(c));
  if (!request_id) return c.text(tooSoon(), 429);
  return c.json({ request_id });
});

app.post("/brew/:request_id/approve", requireOwner, async (c) => {
  const request_id = requestIdParam(c);
  await inngest.send(approvalGranted.create({ request_id }));
  return c.json({ request_id });
});

app.post("/brew/:request_id/reject", requireOwner, async (c) => {
  const request_id = requestIdParam(c);
  await inngest.send(approvalRejected.create({ request_id }));
  const cancelled = { request_id, outcome: "cancelled" as const, message: "Not today. Brew cancelled." };
  for (const progress of await recordOutcome(cancelled)) {
    await inngest.realtime.publish(brewChannel.progress, progress);
  }
  await inngest.realtime.publish(brewChannel.outcome, cancelled);
  return c.json({ request_id });
});

app.post("/push/subscribe", requireOwner, async (c) => {
  const parsed = pushSubscriptionSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.text("Not a push subscription", 400);
  await savePushSubscription(parsed.data);
  return c.body(null, 204);
});

app.delete("/push/subscribe", requireOwner, async (c) => {
  const parsed = pushSubscriptionSchema.pick({ endpoint: true }).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.text("Not a push subscription", 400);
  await deletePushSubscription(parsed.data.endpoint);
  return c.body(null, 204);
});

const finishCalendarSignIn = mcpCallback({
  store: mcpTokenStore,
  clientSecret: googleClientSecret,
  send: (event) => inngest.send(event),
});

app.get("/mcp/callback", requireOwner, async (c) => {
  const res = await finishCalendarSignIn(c.req.raw);
  const location = res.headers.get("location");
  if (location && new URL(location).hostname === "accounts.google.com") {
    const googleSignIn = new URL(location);
    googleSignIn.searchParams.set("access_type", "offline");
    googleSignIn.searchParams.set("prompt", "consent");
    return Response.redirect(googleSignIn.toString(), 302);
  }
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  headers.set("location", "/");
  return new Response(null, { status: 302, headers });
});

app.on(["GET", "PUT", "POST"], "/api/inngest", serve({ client: inngest, functions: [brewCoffee, coffeeOClock, gatherEvidence, ...agents.functions()] }));

export default app;
