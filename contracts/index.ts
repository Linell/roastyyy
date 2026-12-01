import { eventType } from "inngest";
import { z } from "zod";

export const brewRequestSchema = z.object({ request_id: z.uuid() });

export const defaultTimezone = "America/Los_Angeles";

export const brewRequested = eventType("roastyyy/brew.requested", {
  schema: brewRequestSchema.extend({ timezone: z.string().optional() }),
});

export const coffeeWanted = eventType("roastyyy/coffee.wanted", {
  schema: z.object({}),
});

export const approvalGranted = eventType("roastyyy/approval.granted", {
  schema: brewRequestSchema,
});

export const approvalRejected = eventType("roastyyy/approval.rejected", {
  schema: brewRequestSchema,
});

export const brewStarted = eventType("roastyyy/brew.started", {
  schema: brewRequestSchema,
});

export const powerSchema = z.enum(["on", "off"]);

export const alexaSetDeviceInputSchema = z.object({
  power: powerSchema,
});

export const alexaSetDeviceOutputSchema = z.object({
  alexa_names: z.array(z.string()),
  power: powerSchema,
  confirmed: z
    .boolean()
    .describe("False when Alexa accepted the command but didn't report every new state in time"),
});

export const deviceSet = eventType("roastyyy/device.set", {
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

export const photoRequested = eventType("roastyyy/photo.requested", {
  schema: takePhotoInputSchema,
});

export const photoCapturedSchema = z.object({
  request_id: z.uuid(),
  key: z.string(),
});

export const photoCaptured = eventType("roastyyy/photo.captured", {
  schema: photoCapturedSchema,
});

export const potVerdictSchema = z.object({
  request_id: z.uuid(),
  pot: z.boolean().describe("The coffee pot is seated on the warming plate"),
  water: z.boolean().describe("There is visible water in the coffee maker's reservoir"),
  remark: z.string().describe("The Drip Detective's one-sentence take on the frames"),
  frames: z.number().int().describe("How many frames the verdict looked at"),
});

export const potVerdict = eventType("roastyyy/pot.verdict", {
  schema: potVerdictSchema,
});

export const schemas = {
  BrewRequest: brewRequestSchema,
  AlexaSetDeviceInput: alexaSetDeviceInputSchema,
  AlexaSetDeviceOutput: alexaSetDeviceOutputSchema,
  TakePhotoInput: takePhotoInputSchema,
  TakePhotoOutput: takePhotoOutputSchema,
  PhotoCaptured: photoCapturedSchema,
  PotVerdict: potVerdictSchema,
};
