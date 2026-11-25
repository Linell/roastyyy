import { eventType } from "inngest";
import { z } from "zod";

export const toastRequestSchema = z.object({ request_id: z.uuid() });

export const toastRequested = eventType("toastyyy/toast.requested", {
  schema: toastRequestSchema,
});

export const approvalGranted = eventType("toastyyy/approval.granted", {
  schema: toastRequestSchema,
});

export const approvalRejected = eventType("toastyyy/approval.rejected", {
  schema: toastRequestSchema,
});

export const toastStarted = eventType("toastyyy/toast.started", {
  schema: toastRequestSchema,
});

export const deviceSchema = z.enum(["toaster", "coffee"]);
export const powerSchema = z.enum(["on", "off"]);

export const alexaSetDeviceInputSchema = z.object({
  device: deviceSchema,
  power: powerSchema,
});

export const alexaSetDeviceOutputSchema = z.object({
  device: deviceSchema,
  alexa_names: z.array(z.string()),
  power: powerSchema,
  confirmed: z
    .boolean()
    .describe("False when Alexa accepted the command but didn't report every new state in time"),
});

export const deviceSet = eventType("toastyyy/device.set", {
  schema: alexaSetDeviceInputSchema,
});

export const schemas = {
  ToastRequest: toastRequestSchema,
  AlexaSetDeviceInput: alexaSetDeviceInputSchema,
  AlexaSetDeviceOutput: alexaSetDeviceOutputSchema,
};
