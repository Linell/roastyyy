import { eventType } from "inngest";
import { z } from "zod";

export const toastRequestSchema = z.object({ request_id: z.uuid() });

export const defaultTimezone = "America/Los_Angeles";

export const toastRequested = eventType("toastyyy/toast.requested", {
  schema: toastRequestSchema.extend({ timezone: z.string().optional() }),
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

export const frameUploadSchema = z.object({
  key: z.string().describe("R2 object key, also the path under /frames/"),
  upload_url: z.url().describe("Signed, short-lived PUT URL for one JPEG"),
});

export const takePhotoInputSchema = z.object({
  request_id: z.uuid(),
  frames: z.array(frameUploadSchema).min(1),
});

export const takePhotoOutputSchema = z.object({
  keys: z.array(z.string()),
});

export const photoRequested = eventType("toastyyy/photo.requested", {
  schema: takePhotoInputSchema,
});

export const photoCapturedSchema = z.object({
  request_id: z.uuid(),
  key: z.string(),
});

export const photoCaptured = eventType("toastyyy/photo.captured", {
  schema: photoCapturedSchema,
});

export const breadVerdictSchema = z.object({
  request_id: z.uuid(),
  bread: z.boolean(),
  lever_down: z.boolean(),
  remark: z.string().describe("The inspector's one-sentence take on the frames"),
  frames: z.number().int().describe("How many frames the verdict looked at"),
});

export const breadVerdict = eventType("toastyyy/bread.verdict", {
  schema: breadVerdictSchema,
});

export const schemas = {
  ToastRequest: toastRequestSchema,
  AlexaSetDeviceInput: alexaSetDeviceInputSchema,
  AlexaSetDeviceOutput: alexaSetDeviceOutputSchema,
  TakePhotoInput: takePhotoInputSchema,
  TakePhotoOutput: takePhotoOutputSchema,
  PhotoCaptured: photoCapturedSchema,
  BreadVerdict: breadVerdictSchema,
};
