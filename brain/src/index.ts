import { approvalGranted, approvalRejected, toastRequestSchema } from "@toastyyy/contracts";
import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { serve } from "inngest/hono";
import { getSubscriptionToken } from "inngest/realtime";
import { identify, requireOwner } from "./auth.ts";
import { inngest, requestToast, toastChannel } from "./client.ts";
import { makeToast } from "./functions/make-toast.ts";

const app = new Hono();

function requestIdParam(c: Context) {
  const parsed = toastRequestSchema.safeParse({ request_id: c.req.param("id") });
  if (!parsed.success) throw new HTTPException(400, { message: "Not a toast request id" });
  return parsed.data.request_id;
}

app.get("/viewer", async (c) => {
  const viewer = await identify(c).catch(() => "signed-out");
  return c.json({ owner: viewer === "owner" });
});

app.get("/login", requireOwner, (c) => c.redirect("/"));

app.get("/realtime/token", async (c) => {
  const { key, apiBaseUrl } = await getSubscriptionToken(inngest, {
    channel: toastChannel,
    topics: ["progress"],
  });
  return c.json({ key, apiBaseUrl, channel: toastChannel.name, topics: ["progress"] });
});

app.post("/toast", requireOwner, async (c) => {
  const request_id = await requestToast();
  await inngest.realtime.publish(toastChannel.progress, { request_id, stage: "requested" });
  return c.json({ request_id });
});

app.post("/toast/:id/approve", requireOwner, async (c) => {
  const request_id = requestIdParam(c);
  await inngest.send(approvalGranted.create({ request_id }));
  return c.json({ request_id });
});

app.post("/toast/:id/reject", requireOwner, async (c) => {
  const request_id = requestIdParam(c);
  await inngest.send(approvalRejected.create({ request_id }));
  await inngest.realtime.publish(toastChannel.progress, { request_id, stage: "cancelled" });
  return c.json({ request_id });
});

app.on(["GET", "PUT", "POST"], "/api/inngest", serve({ client: inngest, functions: [makeToast] }));

export default app;
