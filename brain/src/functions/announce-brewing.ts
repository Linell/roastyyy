import { brewStarted, defaultTimezone } from "@roastyyy/contracts";
import { inngest } from "../client.ts";
import { notifyOwner } from "../push.ts";
import { BREW_MINUTES } from "./brew-timer.ts";

export const announceBrewing = inngest.createFunction(
  {
    id: "announce-brewing",
    triggers: [brewStarted],
  },
  async ({ event, step }) => {
    const { request_id } = event.data;
    const ready = new Date(event.ts + BREW_MINUTES * 60_000).toLocaleTimeString("en-US", {
      timeZone: defaultTimezone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    await step.run("push-brewing", () =>
      notifyOwner({ title: "☕ Brewing", body: `Ready around ${ready}`, tag: request_id }),
    );
  },
);
