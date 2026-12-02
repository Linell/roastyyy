import { brewRequested, coffeeWanted } from "@roastyyy/contracts";
import { inngest } from "../client.ts";

export const coffeeOClock = inngest.createFunction(
  {
    id: "coffee-o-clock",
    triggers: [{ cron: "TZ=America/Los_Angeles 0 7 * * *" }, coffeeWanted],
  },
  async ({ step }) => {
    const request_id = await step.run("new-request-id", () => crypto.randomUUID());
    await step.sendEvent("brew-requested", brewRequested.create({ request_id }));
    return { request_id };
  },
);
