import { coffeeWanted } from "@roastyyy/contracts";
import { inngest, brewChannel } from "../client.ts";
import { tooSoon, wantCoffee } from "../want-coffee.ts";

export const coffeeOClock = inngest.createFunction(
  {
    id: "coffee-o-clock",
    triggers: [{ cron: "TZ=America/Los_Angeles 0 7 * * *" }, coffeeWanted],
  },
  async ({ step }) => {
    const request_id = await wantCoffee({
      check: (name, fn) => step.run(name, fn),
      record: (name, fn) => step.run(name, fn),
      publish: (name, progress) => step.realtime.publish(name, brewChannel.progress, progress),
      send: (name, event) => step.sendEvent(name, event),
    });
    return request_id ? { request_id } : { skipped: tooSoon() };
  },
);
