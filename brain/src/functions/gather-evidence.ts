import { potVerdict, photoCaptured } from "@roastyyy/contracts";
import { dripDetective } from "../agents/drip-detective.ts";
import { inngest } from "../client.ts";
import { FRAMES_PER_PHOTO } from "../frames.ts";

export const gatherEvidence = inngest.createFunction(
  {
    id: "gather-pot-evidence",
    triggers: [photoCaptured],
    batchEvents: { maxSize: FRAMES_PER_PHOTO, timeout: "10s", key: "event.data.request_id" },
  },
  async ({ events, step }) => {
    const { request_id } = events[0].data;
    const keys = events.map((event) => event.data.key);
    const { pot, water, remark } = await dripDetective.start({ request_id, keys }).result();
    const verdict = { pot, water, remark, frames: keys.length };
    await step.sendEvent("pot-verdict", potVerdict.create({ request_id, ...verdict }));
    return verdict;
  },
);
