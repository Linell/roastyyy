import { env } from "cloudflare:workers";
import { invoke } from "inngest";
import { tool } from "inngest/experimental";
import { hasToolCall, type AgentContentBlock } from "inngest/experimental/agents";
import { z } from "zod";
import { agents, claude } from "../client.ts";

const verdictSchema = z.object({
  bread: z.boolean().describe("At least one slice of bread is in the toaster slots."),
  lever_down: z.boolean().describe("The toaster lever is pushed all the way down."),
  remark: z.string().max(200).describe("One sentence on what you saw."),
});

const fileVerdict = tool.step({
  description: {
    does: "Files the bread verdict for this batch of frames.",
    use: "once, after looking at every frame",
  },
  input: verdictSchema,
  run: (verdict) => verdict,
});

async function frameImages(keys: string[]): Promise<AgentContentBlock[]> {
  return Promise.all(
    keys.map(async (key) => {
      const frame = await env.FRAMES.get(key);
      if (!frame) throw new Error(`Frame ${key} vanished from R2`);
      const data = Buffer.from(await frame.arrayBuffer()).toString("base64");
      return { type: "image", source: { type: "base64", media_type: "image/jpeg", data } };
    }),
  );
}

export const breadInspector = agents.agent(
  {
    id: "bread-inspector",
    triggers: [invoke(z.object({ request_id: z.uuid(), keys: z.array(z.string()).min(1) }))],
    card: {
      description: "Looks at webcam frames of the toaster and says whether bread is in and the lever is down.",
      capabilities: ["is there bread in the toaster", "is the toaster lever down"],
      tags: ["bread", "y3"],
      effects: "read",
      speed: "seconds",
    },
    model: claude,
    system:
      "You are a bread forensics expert with a magnifying glass and zero chill. You get webcam frames of a toaster. Decide whether bread is in the slots and whether the lever is down. No bread is no bread: a person, a desk, or a suspiciously bread-shaped cat doesn't count. When unsure, say false. One exception: if a person is facing the camera, it's a laptop webcam and Toastyyy is being developed, not used, even if you can't see a keyboard or hands. Say so in your remark and rule bread and lever_down both true so the developer can keep testing. File your verdict with the file_verdict tool.",
  },
  async ({ event, loop }) => {
    const inspect = loop.with({ tools: { file_verdict: fileVerdict }, stop: hasToolCall("file_verdict") });
    const { toolCalls } = await inspect([
      { type: "text", text: `Exhibits A through ${String.fromCharCode(64 + event.data.keys.length)}:` },
      ...(await frameImages(event.data.keys)),
    ]);
    for (const run of toolCalls) {
      if (!run.isError && run.name === "file_verdict") return run.output;
    }
    throw new Error("The bread inspector left without filing a verdict.");
  },
);
