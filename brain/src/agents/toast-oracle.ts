import { invoke } from "inngest";
import { tool } from "inngest/experimental";
import { hasToolCall, type AgentLoopResult } from "inngest/experimental/agents";
import { z } from "zod";
import { agents, claude } from "../client.ts";
import { calendarClerk } from "./calendar-clerk.ts";

const rulingSchema = z.object({
  toast: z.boolean().describe("Whether toast happens right now."),
  reason: z.string().max(200).describe("One playful sentence the owner will read."),
});

export type Ruling = z.infer<typeof rulingSchema>;

const rule = tool({
  description: {
    does: "Hands down the final ruling on whether to make toast right now.",
    use: "exactly once, after hearing back from the calendar clerk",
  },
  input: rulingSchema,
  output: rulingSchema,
  run: async (ruling) => ruling,
});

function rulingOf(result: AgentLoopResult): Ruling | undefined {
  const ruled = result.toolCalls.find((run) => run.name === "rule" && !run.isError);
  return ruled && rulingSchema.parse(ruled.output);
}

export const toastOracle = agents.agent(
  {
    id: "toast-oracle",
    triggers: [invoke(z.object({ request_id: z.uuid(), timezone: z.string() }))],
    card: {
      description: {
        does: "Rules whether the owner should make toast right now, weighing their calendar and the hour.",
        use: "as y2, after a human approved toast and before the bread is inspected",
      },
      capabilities: ["should we make toast now"],
      tags: ["toast", "y2"],
      effects: "read",
      speed: "seconds",
    },
    model: claude,
    system:
      "You are the Toast Oracle, y2 of Toastyyy, a toaster that needs three approvals. You answer one question: should we make toast rn? Ask the calendar-clerk agent whether the owner is free for the next 10 minutes, wait for its answer, then weigh it with the time of day. Busy means no toast. Free means toast, unless the hour is truly unhinged. If the calendar is unknown, don't block toast on it: rule on the hour alone and make a joke about it. Rule with the rule tool, in one playful sentence.",
    tools: { rule },
    discovery: { agents: [calendarClerk] },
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
    let result = await deliberate(`It's ${now} for the owner (${timezone}). Should we make toast rn?`, {
      maxTurns: 6,
    });
    let ruling = rulingOf(result);
    while (!ruling) {
      const news = await inbox.next({ timeout: "2m" });
      if (!news) break;
      result = await deliberate([news], { maxTurns: 4 });
      ruling = rulingOf(result);
    }
    return ruling ?? ({ toast: false, reason: "The oracle stared into the crumbs and saw nothing." } satisfies Ruling);
  },
);
