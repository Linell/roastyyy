import {
  approvalGranted,
  approvalRejected,
  breadVerdict,
  defaultTimezone,
  toastRequested,
  toastStarted,
} from "@toastyyy/contracts";
import { env } from "cloudflare:workers";
import { NonRetriableError } from "inngest";
import { toastOracle } from "../agents/toast-oracle.ts";
import { inngest, toastChannel, type ToastStage } from "../client.ts";
import { frameUploads } from "../frames.ts";
import { recordProgress } from "../runs.ts";
import { alexaSetDevice, takePhoto } from "../hands.ts";

const sameRequest = "async.data.request_id == event.data.request_id";

function roast({ bread, lever_down }: { bread: boolean; lever_down: boolean }) {
  if (!bread) return "No bread in the toaster. You asked for toast with nothing to toast.";
  if (!lever_down) return "Bread's in, lever's up. The toaster won't push it down for you.";
  return null;
}

export const makeToast = inngest.createFunction(
  {
    id: "make-toast",
    triggers: [toastRequested],
    debounce: { period: "5s", timeout: "2m" },
    throttle: { limit: 1, period: env.TOAST_PERIOD },
    cancelOn: [{ event: approvalRejected, if: sameRequest }],
    onFailure: async ({ event, error, step }) => {
      const denied = { request_id: event.data.event.data.request_id, stage: "denied" as const, message: error.message };
      await step.run("record-denied", () => recordProgress(denied));
      await step.realtime.publish("publish-denied", toastChannel.progress, denied);
    },
  },
  async ({ event, step }) => {
    const { request_id, timezone = defaultTimezone } = event.data;
    const publishStage = async (stage: ToastStage) => {
      await step.run(`record-${stage}`, () => recordProgress({ request_id, stage }));
      await step.realtime.publish(`publish-${stage}`, toastChannel.progress, { request_id, stage });
    };

    await publishStage("waiting");
    const approval = await step.waitForEvent("approval-y1-human", {
      event: approvalGranted,
      timeout: "10m",
      if: sameRequest,
    });
    if (!approval) throw new NonRetriableError("Approval expired, toast denied");
    await publishStage("approved");

    await publishStage("deliberating");
    const ruling = await toastOracle.start({ request_id, timezone }).result();
    if (!ruling.toast) throw new NonRetriableError(ruling.reason);

    await publishStage("inspecting");
    const frames = await step.run("sign-frame-uploads", () => frameUploads(request_id));
    const [verdict] = await Promise.all([
      step.waitForEvent("approval-y3-bread-forensics", {
        event: breadVerdict,
        timeout: "1m",
        if: sameRequest,
      }),
      step.invoke("take-photo", {
        function: takePhoto,
        data: { request_id, frames },
        timeout: "1m",
      }),
    ]);
    if (!verdict) throw new NonRetriableError("Bread forensics never came back. Toast denied.");
    const failure = roast(verdict.data);
    if (failure) throw new NonRetriableError(failure);

    await step.invoke("plug-on", {
      function: alexaSetDevice,
      data: { device: "toaster", power: "on" },
      timeout: "1m",
    });
    await step.sendEvent("toast-started", toastStarted.create({ request_id }));
    await publishStage("toasting");
    await step.sleep("toasting", "3m");
    await step.invoke("plug-off", {
      function: alexaSetDevice,
      data: { device: "toaster", power: "off" },
      timeout: "1m",
    });
    await publishStage("done");
  },
);
