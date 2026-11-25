import { toastRequested } from "@toastyyy/contracts";
import { Inngest } from "inngest";
import { realtime } from "inngest/realtime";
import { z } from "zod";

export const inngest = new Inngest({ id: "toastyyy-brain" });

const toastStageSchema = z.enum([
  "requested",
  "waiting",
  "approved",
  "inspecting",
  "toasting",
  "done",
  "denied",
  "cancelled",
]);

export type ToastStage = z.infer<typeof toastStageSchema>;

export const toastChannel = realtime.channel({
  name: "toast",
  topics: {
    progress: {
      schema: z.object({
        request_id: z.uuid(),
        stage: toastStageSchema,
        message: z.string().optional(),
      }),
    },
    frame: {
      schema: z.object({
        request_id: z.uuid(),
        key: z.string(),
        url: z.string(),
      }),
    },
  },
});

export async function requestToast() {
  const request_id = crypto.randomUUID();
  await inngest.send(toastRequested.create({ request_id }));
  return request_id;
}
