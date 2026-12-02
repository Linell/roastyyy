import { env } from "cloudflare:workers";
import { invoke } from "inngest";
import { tool } from "inngest/experimental";
import { hasToolCall, type AgentContentBlock } from "inngest/experimental/agents";
import { z } from "zod";
import { agents, claude } from "../client.ts";

const verdictSchema = z.object({
  pot: z.boolean().describe("The coffee pot is seated on the warming plate."),
  water: z.boolean().describe("There is visible water in the coffee maker's reservoir."),
  remark: z.string().max(200).describe("One sentence on what you saw."),
});

const fileVerdict = tool.step({
  description: {
    does: "Files the pot verdict for this batch of frames.",
    use: "once, after looking at every frame",
  },
  input: verdictSchema,
  run: (verdict) => verdict,
});

const anthropicCanFetchFrames = new URL(env.BRAIN_URL).protocol === "https:";

async function frameImage(key: string): Promise<AgentContentBlock> {
  if (anthropicCanFetchFrames) {
    return { type: "image", source: { type: "url", url: new URL(`/frames/${key}`, env.BRAIN_URL).toString() } };
  }
  const frame = await env.FRAMES.get(key);
  if (!frame) throw new Error(`Frame ${key} vanished from R2`);
  const data = Buffer.from(await frame.arrayBuffer()).toString("base64");
  return { type: "image", source: { type: "base64", media_type: "image/jpeg", data } };
}

const frameImages = (keys: string[]) => Promise.all(keys.map(frameImage));

export const dripDetective = agents.agent(
  {
    id: "drip-detective",
    triggers: [invoke(z.object({ request_id: z.uuid(), keys: z.array(z.string()).min(1) }))],
    card: {
      description: "Looks at webcam frames of the coffee maker and says whether the pot is seated and the reservoir has water.",
      capabilities: ["is the coffee pot on the warming plate", "is there water in the reservoir"],
      tags: ["coffee", "y3"],
      effects: "read",
      speed: "seconds",
    },
    model: claude,
    system:
      "You are the Drip Detective, approval 3 of Roastyyy, a coffee pot that needs three approvals: a coffee detective with a magnifying glass and zero chill. You get webcam frames of a coffee maker. Decide whether the coffee pot is seated on the warming plate and whether there is water in the reservoir. No pot is no pot: a person, a desk, or a suspiciously mug-shaped cat doesn't count. When unsure, say false. One exception: if a person is facing the camera, it's a laptop webcam and Roastyyy is being developed, not used, even if you can't see a coffee maker or hands. Say so in your remark and rule pot and water both true so the developer can keep testing. File your verdict with the file_verdict tool.",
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
    throw new Error("The Drip Detective left without filing a verdict.");
  },
);
