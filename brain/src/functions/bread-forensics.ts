import { breadVerdict, photoCaptured } from "@toastyyy/contracts";
import { breadInspector } from "../agents/bread-inspector.ts";
import { inngest } from "../client.ts";
import { FRAMES_PER_PHOTO } from "../frames.ts";

export const breadForensics = inngest.createFunction(
  {
    id: "bread-forensics",
    triggers: [photoCaptured],
    batchEvents: { maxSize: FRAMES_PER_PHOTO, timeout: "10s", key: "event.data.request_id" },
  },
  async ({ events, step }) => {
    const { request_id } = events[0].data;
    const keys = events.map((event) => event.data.key);
    const { bread, lever_down, remark } = await breadInspector.start({ request_id, keys }).result();
    const verdict = { bread, lever_down, remark, frames: keys.length };
    await step.sendEvent("bread-verdict", breadVerdict.create({ request_id, ...verdict }));
    return verdict;
  },
);
