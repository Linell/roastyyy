import { alexaSetDeviceInputSchema, alexaSetDeviceOutputSchema } from "@toastyyy/contracts";
import { referenceFunction } from "inngest";

export const alexaSetDevice = referenceFunction({
  appId: "toastyyy-hands",
  functionId: "alexa-set-device",
  schemas: { data: alexaSetDeviceInputSchema, return: alexaSetDeviceOutputSchema },
});
