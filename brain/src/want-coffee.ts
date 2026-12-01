import { brewRequested } from "@roastyyy/contracts";
import { env } from "cloudflare:workers";
import { brewChannel, inngest, type BrewProgress } from "./client.ts";
import { brewedRecently, recordRequested } from "./runs.ts";

export type Doer = {
  check: (name: string, fn: () => Promise<boolean>) => Promise<boolean>;
  record: (name: string, fn: () => Promise<string>) => Promise<string>;
  publish: (name: string, progress: BrewProgress) => Promise<unknown>;
  send: (name: string, event: ReturnType<typeof brewRequested.create>) => Promise<unknown>;
};

export const rightNow: Doer = {
  check: (_, fn) => fn(),
  record: (_, fn) => fn(),
  publish: (_, progress) => inngest.realtime.publish(brewChannel.progress, progress),
  send: (_, event) => inngest.send(event),
};

export const tooSoon = () => `The coffee maker is descaling its soul. One brew per ${env.BREW_PERIOD}, come back later.`;

export async function wantCoffee(does: Doer, timezone?: string) {
  if (await does.check("check-brewed-recently", () => brewedRecently(env.BREW_PERIOD))) return null;
  const request_id = await does.record("record-requested", async () => {
    const request_id = crypto.randomUUID();
    await recordRequested(request_id);
    return request_id;
  });
  await does.publish("publish-request-passed", { request_id, step: "request", status: "passed" });
  await does.send("brew-requested", brewRequested.create({ request_id, ...(timezone && { timezone }) }));
  return request_id;
}
