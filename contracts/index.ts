import { eventType } from "inngest";
import { z } from "zod";

export const helloSaidSchema = z.object({ name: z.string() });

export const helloSaid = eventType("toastyyy/hello.said", {
  schema: helloSaidSchema,
});

// Every schema here becomes a Pydantic model in hands/toastyyy_hands/contracts.py.
export const schemas = {
  HelloSaid: helloSaidSchema,
};
