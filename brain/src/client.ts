import Anthropic from "@anthropic-ai/sdk";
import { brewRequested } from "@roastyyy/contracts";
import { env } from "cloudflare:workers";
import { Inngest } from "inngest";
import { inboxMiddleware } from "inngest/experimental";
import { anthropic, createAgents } from "inngest/experimental/agents";
import { realtime } from "inngest/realtime";
import { z } from "zod";

export const inngest = new Inngest({ id: "roastyyy-brain", middleware: [inboxMiddleware()] });

export const agents = createAgents(inngest);

export const claude = anthropic({
  model: "claude-sonnet-5-5",
  client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }),
});

export const brewSteps = ["request", "y1", "y2", "y3", "brew"] as const;

const brewStepSchema = z.enum(brewSteps);

export type BrewStep = z.infer<typeof brewStepSchema>;

const stepStatusSchema = z.enum(["pending", "running", "passed", "failed", "skipped"]);

export type StepStatus = z.infer<typeof stepStatusSchema>;

const brewProgressSchema = z.object({
  request_id: z.uuid(),
  step: brewStepSchema,
  status: stepStatusSchema,
  message: z.string().optional(),
});

export type BrewProgress = z.infer<typeof brewProgressSchema>;

const brewOutcomeSchema = z.object({
  request_id: z.uuid(),
  outcome: z.enum(["brewed", "denied", "cancelled"]),
  message: z.string().optional(),
});

export type BrewOutcome = z.infer<typeof brewOutcomeSchema>;

export const brewChannel = realtime.channel({
  name: "brew",
  topics: {
    progress: {
      schema: brewProgressSchema,
    },
    outcome: {
      schema: brewOutcomeSchema,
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

export async function requestBrew(timezone: string) {
  const request_id = crypto.randomUUID();
  await inngest.send(brewRequested.create({ request_id, timezone }));
  return request_id;
}
