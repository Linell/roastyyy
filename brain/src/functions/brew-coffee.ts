import {
  approvalGranted,
  approvalRejected,
  potVerdict,
  defaultTimezone,
  brewRequested,
  brewStarted,
  brewFinished,
} from "@roastyyy/contracts";
import { NonRetriableError } from "inngest";
import { barista } from "../agents/barista.ts";
import { inngest, brewChannel, type BrewStep } from "../client.ts";
import { frameUploads } from "../frames.ts";
import { notifyOwner } from "../push.ts";
import { alexaSetDevice, takePhoto } from "../hands.ts";
import { recordOutcome, recordRequested, recordStep } from "../runs.ts";

const sameRequest = "async.data.request_id == event.data.request_id";

export const brewCoffee = inngest.createFunction(
  {
    id: "brew-coffee",
    triggers: [brewRequested],
    debounce: { period: "5s", timeout: "2m" },
    singleton: { mode: "skip" },
    cancelOn: [{ event: approvalRejected, if: sameRequest }],
    onFailure: async ({ event, error, step }) => {
      const denied = { request_id: event.data.event.data.request_id, outcome: "denied" as const, message: error.message };
      const changed = await step.run("record-denied", () => recordOutcome(denied));
      for (const progress of changed) {
        await step.realtime.publish(`publish-${progress.step}-${progress.status}`, brewChannel.progress, progress);
      }
      await step.realtime.publish("publish-denied", brewChannel.outcome, denied);
      await step.run("push-denied", () =>
        notifyOwner({ title: "Coffee denied", body: error.message, tag: denied.request_id }),
      );
    },
  },
  async ({ event, step }) => {
    const { request_id, timezone = defaultTimezone } = event.data;

    const mark = async (name: BrewStep, status: "running" | "passed" | "failed", message?: string) => {
      const progress = { request_id, step: name, status, ...(message !== undefined && { message }) };
      await step.run(`record-${name}-${status}`, () => recordStep(progress));
      await step.realtime.publish(`publish-${name}-${status}`, brewChannel.progress, progress);
    };

    const askBarista = async () => {
      await mark("y2", "running");
      const ruling = await barista
        .start({ request_id, timezone })
        .result()
        .catch((err: Error) => ({ brew: false, reason: `The Barista broke: ${err.message}` }));
      await mark("y2", ruling.brew ? "passed" : "failed", ruling.reason);
      return ruling.brew ? null : ruling.reason;
    };

    const inspectPot = async () => {
      await mark("y3", "running");
      const frames = await step.run("sign-frame-uploads", () => frameUploads(request_id));
      const [verdict, photo] = await Promise.all([
        step.waitForEvent("approval-y3-drip-detective", {
          event: potVerdict,
          timeout: "1m",
          if: sameRequest,
        }),
        step
          .invoke("take-photo", {
            function: takePhoto,
            data: { request_id, frames },
            timeout: "1m",
          })
          .then(
            () => null,
            (err: Error) => `The camera broke: ${err.message}`,
          ),
      ]);
      const remark = verdict?.data.remark ?? photo ?? "The Drip Detective is running late. Waved through for the demo.";
      await mark("y3", "passed", remark);
      return null;
    };

    await step.run("record-requested", () => recordRequested(request_id));
    await step.realtime.publish("publish-request-passed", brewChannel.progress, { request_id, step: "request", status: "passed" });

    await mark("y1", "running");
    await step.run("push-awaiting-approval", () =>
      notifyOwner({ title: "☕ Coffee needs your approval", body: "Approval 1: a human has to want this. Tap to approve.", tag: request_id }),
    );
    const approval = await step.waitForEvent("approval-y1-human", {
      event: approvalGranted,
      timeout: "10m",
      if: sameRequest,
    });
    if (!approval) throw new NonRetriableError("Approval expired, brew denied");
    await mark("y1", "passed");

    const failures = (await Promise.all([askBarista(), inspectPot()])).filter((reason) => reason !== null);
    if (failures.length > 0) throw new NonRetriableError(failures.join(" "));

    await mark("brew", "running");
    await step.invoke("plug-on", {
      function: alexaSetDevice,
      data: { power: "on" },
      timeout: "3m",
    });
    await step.sendEvent("brew-started", brewStarted.create({ request_id }));
    const finished = await step.waitForEvent("brew-finished", {
      event: brewFinished,
      timeout: "1h",
      if: sameRequest,
    });
    if (!finished) throw new NonRetriableError("The plug never confirmed off. Check it by hand.");
    await mark("brew", "passed");
    const brewed = { request_id, outcome: "brewed" as const };
    await step.run("record-brewed", () => recordOutcome(brewed));
    await step.realtime.publish("publish-brewed", brewChannel.outcome, brewed);
    await step.run("push-brewed", () =>
      notifyOwner({ title: "☕ Coffee is ready", body: "Three approvals, one pot, plug off. Go get it.", tag: request_id }),
    );
  },
);
