import { approvalGranted, approvalRejected, toastRequestSchema } from "@toastyyy/contracts";
import { env } from "cloudflare:workers";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { mcpCallback } from "inngest/experimental";
import { serve } from "inngest/hono";
import { getSubscriptionToken } from "inngest/realtime";
import { googleClientSecret } from "./agents/calendar-clerk.ts";
import { identify, requireOwner, timezoneOf } from "./auth.ts";
import { agents, inngest, requestToast, toastChannel } from "./client.ts";
import { isFrameKey, uploadAllowed } from "./frames.ts";
import { breadForensics } from "./functions/bread-forensics.ts";
import { makeToast } from "./functions/make-toast.ts";
import { mcpTokenStore } from "./mcp-token-store.ts";
import { activeRun, pastRuns, recordProgress } from "./runs.ts";

const MAX_FRAME_BYTES = 2 * 1024 * 1024;

const app = new Hono();

function requestIdParam(c: Context) {
  const parsed = toastRequestSchema.safeParse({ request_id: c.req.param("request_id") });
  if (!parsed.success) throw new HTTPException(400, { message: "Not a toast request id" });
  return parsed.data.request_id;
}

function frameKeyParam(c: Context) {
  const key = `${c.req.param("request_id")}/${c.req.param("file")}`;
  if (!isFrameKey(key)) throw new HTTPException(404, { message: "No such frame" });
  return key;
}

app.get("/viewer", async (c) => {
  const viewer = await identify(c).catch(() => "signed-out");
  return c.json({ owner: viewer === "owner" });
});

app.get("/login", requireOwner, (c) => c.redirect("/"));

app.get("/realtime/token", async (c) => {
  const owner = (await identify(c).catch(() => "signed-out")) === "owner";
  const topics: ("progress" | "frame" | "calendar")[] = owner ? ["progress", "frame", "calendar"] : ["progress", "frame"];
  const { key, apiBaseUrl } = await getSubscriptionToken(inngest, { channel: toastChannel, topics });
  return c.json({ key, apiBaseUrl, channel: toastChannel.name, topics });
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
  await inngest.realtime.publish(toastChannel.frame, {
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

app.post("/toast", requireOwner, async (c) => {
  const request_id = await requestToast(await timezoneOf(c));
  const requested = { request_id, stage: "requested" as const };
  await recordProgress(requested);
  await inngest.realtime.publish(toastChannel.progress, requested);
  return c.json({ request_id });
});

app.post("/toast/:request_id/approve", requireOwner, async (c) => {
  const request_id = requestIdParam(c);
  await inngest.send(approvalGranted.create({ request_id }));
  return c.json({ request_id });
});

app.post("/toast/:request_id/reject", requireOwner, async (c) => {
  const request_id = requestIdParam(c);
  await inngest.send(approvalRejected.create({ request_id }));
  const cancelled = { request_id, stage: "cancelled" as const };
  await recordProgress(cancelled);
  await inngest.realtime.publish(toastChannel.progress, cancelled);
  return c.json({ request_id });
});

const finishCalendarSignIn = mcpCallback({
  store: mcpTokenStore,
  clientSecret: googleClientSecret,
  send: (event) => inngest.send(event),
});

app.get("/mcp/callback", requireOwner, async (c) => {
  const res = await finishCalendarSignIn(c.req.raw);
  if (!res.ok) return res;
  const headers = new Headers(res.headers);
  headers.set("location", "/");
  return new Response(null, { status: 302, headers });
});

app.on(["GET", "PUT", "POST"], "/api/inngest", serve({ client: inngest, functions: [makeToast, breadForensics, ...agents.functions()] }));

export default app;
