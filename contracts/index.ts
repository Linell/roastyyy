import { eventType } from "inngest";
import { z } from "zod";

export const helloSaidSchema = z.object({ name: z.string() });

export const helloSaid = eventType("toastyyy/hello.said", {
  schema: helloSaidSchema,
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
  HelloSaid: helloSaidSchema,
  AlexaSetDeviceInput: alexaSetDeviceInputSchema,
  AlexaSetDeviceOutput: alexaSetDeviceOutputSchema,
};
