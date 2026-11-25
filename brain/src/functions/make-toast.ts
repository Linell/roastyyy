import { approvalGranted, approvalRejected, toastRequested, toastStarted } from "@toastyyy/contracts";
import { env } from "cloudflare:workers";
import { NonRetriableError } from "inngest";
import { inngest, toastChannel, type ToastStage } from "../client.ts";
import { frameUploads } from "../frames.ts";
import { alexaSetDevice, takePhoto } from "../hands.ts";

const sameRequest = "async.data.request_id == event.data.request_id";

export const makeToast = inngest.createFunction(
  {
    id: "make-toast",
    triggers: [toastRequested],
    debounce: { period: "30s", timeout: "2m" },
    throttle: { limit: 1, period: env.TOAST_PERIOD },
    cancelOn: [{ event: approvalRejected, if: sameRequest }],
    onFailure: async ({ event, error, step }) => {
      await step.realtime.publish("publish-denied", toastChannel.progress, {
        request_id: event.data.event.data.request_id,
        stage: "denied",
        message: error.message,
      });
    },
  },
  async ({ event, step }) => {
    const { request_id } = event.data;
    const publishStage = (stage: ToastStage) =>
      step.realtime.publish(`publish-${stage}`, toastChannel.progress, { request_id, stage });

    await publishStage("waiting");
    const approval = await step.waitForEvent("approval-y1-human", {
      event: approvalGranted,
      timeout: "10m",
      if: sameRequest,
    });
    if (!approval) throw new NonRetriableError("Approval expired, toast denied");
    await publishStage("approved");

    await publishStage("inspecting");
    const frames = await step.run("sign-frame-uploads", () => frameUploads(request_id));
    await step.invoke("take-photo", {
      function: takePhoto,
      data: { request_id, frames },
      timeout: "1m",
    });

    await step.invoke("plug-on", {
      function: alexaSetDevice,
      data: { device: "toaster", power: "on" },
    });
    await step.sendEvent("toast-started", toastStarted.create({ request_id }));
    await publishStage("toasting");
    await step.sleep("toasting", "3m");
    await step.invoke("plug-off", {
      function: alexaSetDevice,
      data: { device: "toaster", power: "off" },
    });
    await publishStage("done");
  },
);
