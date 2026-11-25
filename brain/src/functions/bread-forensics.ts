import { breadVerdict, photoCaptured } from "@toastyyy/contracts";
import { inngest } from "../client.ts";
import { FRAMES_PER_PHOTO } from "../frames.ts";

function inspect(keys: string[]) {
  return { bread: true, lever_down: true, frames: keys.length };
}

export const breadForensics = inngest.createFunction(
  {
    id: "bread-forensics",
    triggers: [photoCaptured],
    batchEvents: { maxSize: FRAMES_PER_PHOTO, timeout: "10s", key: "event.data.request_id" },
  },
  async ({ events, step }) => {
    const { request_id } = events[0].data;
    const keys = events.map((event) => event.data.key);
    const verdict = await step.run("inspect-frames", () => inspect(keys));
    await step.sendEvent("bread-verdict", breadVerdict.create({ request_id, ...verdict }));
    return verdict;
  },
);
