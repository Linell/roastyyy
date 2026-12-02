import { brewFinished, brewStarted } from "@roastyyy/contracts";
import { inngest } from "../client.ts";
import { alexaSetDevice } from "../hands.ts";

export const BREW_MINUTES = 30;

export const brewTimer = inngest.createFunction(
  {
    id: "brew-timer",
    triggers: [brewStarted],
  },
  async ({ event, step }) => {
    const { request_id } = event.data;
    await step.sleep("brewing", `${BREW_MINUTES}m`);
    await step.invoke("plug-off", {
      function: alexaSetDevice,
      data: { power: "off" },
      timeout: "3m",
    });
    await step.sendEvent("brew-finished", brewFinished.create({ request_id }));
  },
);
