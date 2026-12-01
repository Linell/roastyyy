import { invoke } from "inngest";
import { tool } from "inngest/experimental";
import { hasToolCall, type AgentLoopResult } from "inngest/experimental/agents";
import { z } from "zod";
import { agents, claude } from "../client.ts";
import { coffeeBreak } from "./coffee-break.ts";

const rulingSchema = z.object({
  brew: z.boolean().describe("Whether coffee gets brewed right now."),
  reason: z.string().max(200).describe("One playful sentence the owner will read."),
});

export type Ruling = z.infer<typeof rulingSchema>;

const rule = tool({
  description: {
    does: "Hands down the final ruling on whether to brew coffee right now.",
    use: "exactly once, after hearing back from the coffee break",
  },
  input: rulingSchema,
  output: rulingSchema,
  run: async (ruling) => ruling,
});

function rulingOf(result: AgentLoopResult): Ruling | undefined {
  const ruled = result.toolCalls.find((run) => run.name === "rule" && !run.isError);
  return ruled && rulingSchema.parse(ruled.output);
}

export const barista = agents.agent(
  {
    id: "barista",
    triggers: [invoke(z.object({ request_id: z.uuid(), timezone: z.string() }))],
    card: {
      description: {
        does: "Rules whether the owner should brew coffee right now, weighing their calendar and the hour.",
        use: "as approval 2, after a human approved the brew and before the Drip Detective inspects the pot",
      },
      capabilities: ["should we brew coffee now"],
      tags: ["coffee", "y2"],
      effects: "read",
      speed: "seconds",
    },
    model: claude,
    system:
      "You are the Barista, approval 2 of Roastyyy, a coffee pot that needs three approvals. You answer one question: should we brew coffee rn? Ask the coffee-break agent whether the owner is free for the next 10 minutes, wait for its answer, then weigh it with the time of day. Busy means no coffee. Free means coffee, unless the hour is truly unhinged. If the calendar is unknown, don't block the brew on it: rule on the hour alone and make a joke about it. Rule with the rule tool, in one playful sentence.",
    tools: { rule },
    discovery: { agents: [coffeeBreak] },
  },
  async ({ event, inbox, loop }) => {
    await inbox.drain();
    const { timezone } = event.data;
    const now = new Date(event.ts ?? 0).toLocaleString("en-US", {
      timeZone: timezone,
      weekday: "long",
      hour: "numeric",
      minute: "2-digit",
    });
    const deliberate = loop.with({ stop: hasToolCall("rule") });
    let result = await deliberate(`It's ${now} for the owner (${timezone}). Should we brew coffee rn?`, {
      maxTurns: 6,
    });
    let ruling = rulingOf(result);
    while (!ruling) {
      const news = await inbox.next({ timeout: "2m" });
      if (!news) break;
      result = await deliberate([news], { maxTurns: 4 });
      ruling = rulingOf(result);
    }
    return ruling ?? ({ brew: false, reason: "The Barista stared into the grounds and saw nothing." } satisfies Ruling);
  },
);
