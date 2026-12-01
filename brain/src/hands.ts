import {
  alexaSetDeviceInputSchema,
  alexaSetDeviceOutputSchema,
  takePhotoInputSchema,
  takePhotoOutputSchema,
} from "@roastyyy/contracts";
import { referenceFunction } from "inngest";

export const alexaSetDevice = referenceFunction({
  appId: "roastyyy-hands",
  functionId: "alexa-set-device",
  schemas: { data: alexaSetDeviceInputSchema, return: alexaSetDeviceOutputSchema },
});

export const takePhoto = referenceFunction({
  appId: "roastyyy-hands",
  functionId: "take-photo",
  schemas: { data: takePhotoInputSchema, return: takePhotoOutputSchema },
});
