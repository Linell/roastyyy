import { buildPushPayload } from "@block65/webcrypto-web-push";
import { env } from "cloudflare:workers";
import { z } from "zod";

export const pushSubscriptionSchema = z.object({
  endpoint: z.url(),
  keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }),
});

type PushSubscription = z.infer<typeof pushSubscriptionSchema>;

type Notice = { title: string; body: string; tag: string };

type SubscriptionRow = { endpoint: string; p256dh: string; auth: string };

const GONE = [404, 410];

export async function savePushSubscription({ endpoint, keys }: PushSubscription) {
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES (?, ?, ?)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`,
  )
    .bind(endpoint, keys.p256dh, keys.auth)
    .run();
}

export async function deletePushSubscription(endpoint: string) {
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).run();
}

async function pushTo({ endpoint, p256dh, auth }: SubscriptionRow, notice: Notice) {
  const payload = await buildPushPayload(
    { data: notice, options: { ttl: 600, urgency: "high" } },
    { endpoint, expirationTime: null, keys: { p256dh, auth } },
    { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY },
  );
  const res = await fetch(endpoint, payload);
  if (GONE.includes(res.status)) {
    await deletePushSubscription(endpoint);
    return "gone";
  }
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return "sent";
}

export async function notifyOwner(notice: Notice) {
  try {
    const { results } = await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions").all<SubscriptionRow>();
    const pushes = await Promise.allSettled(results.map((row) => pushTo(row, notice)));
    const failed = pushes.flatMap((push) => (push.status === "rejected" ? [String(push.reason)] : []));
    for (const reason of failed) console.error("push failed", reason);
    return {
      sent: pushes.filter((push) => push.status === "fulfilled" && push.value === "sent").length,
      gone: pushes.filter((push) => push.status === "fulfilled" && push.value === "gone").length,
      failed,
    };
  } catch (err) {
    console.error("push failed", err);
    return { sent: 0, gone: 0, failed: [String(err)] };
  }
}
