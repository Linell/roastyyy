import {
  alexaSetDeviceInputSchema,
  alexaSetDeviceOutputSchema,
  takePhotoInputSchema,
  takePhotoOutputSchema,
} from "@toastyyy/contracts";
import { referenceFunction } from "inngest";

export const alexaSetDevice = referenceFunction({
  appId: "toastyyy-hands",
  functionId: "alexa-set-device",
  schemas: { data: alexaSetDeviceInputSchema, return: alexaSetDeviceOutputSchema },
});

export const takePhoto = referenceFunction({
  appId: "toastyyy-hands",
  functionId: "take-photo",
  schemas: { data: takePhotoInputSchema, return: takePhotoOutputSchema },
});
