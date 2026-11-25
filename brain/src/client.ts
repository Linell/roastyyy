import Anthropic from "@anthropic-ai/sdk";
import { toastRequested } from "@toastyyy/contracts";
import { env } from "cloudflare:workers";
import { Inngest } from "inngest";
import { inboxMiddleware } from "inngest/experimental";
import { anthropic, createAgents } from "inngest/experimental/agents";
import { realtime } from "inngest/realtime";
import { z } from "zod";

export const inngest = new Inngest({ id: "toastyyy-brain", middleware: [inboxMiddleware()] });

export const agents = createAgents(inngest);

export const claude = anthropic({
  model: "claude-sonnet-5-5",
  client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }),
});

const toastStageSchema = z.enum([
  "requested",
  "waiting",
  "approved",
  "deliberating",
  "inspecting",
  "toasting",
  "done",
  "denied",
  "cancelled",
]);

export type ToastStage = z.infer<typeof toastStageSchema>;

const toastProgressSchema = z.object({
  request_id: z.uuid(),
  stage: toastStageSchema,
  message: z.string().optional(),
});

export type ToastProgress = z.infer<typeof toastProgressSchema>;

export const toastChannel = realtime.channel({
  name: "toast",
  topics: {
    progress: {
      schema: toastProgressSchema,
    },
    frame: {
      schema: z.object({
        request_id: z.uuid(),
        key: z.string(),
        url: z.string(),
      }),
    },
    calendar: {
      schema: z.object({ connect_url: z.url() }),
    },
  },
});

export async function requestToast(timezone: string) {
  const request_id = crypto.randomUUID();
  await inngest.send(toastRequested.create({ request_id, timezone }));
  return request_id;
}
