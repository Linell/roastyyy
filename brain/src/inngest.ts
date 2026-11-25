import { helloSaid, helloSaidSchema } from "@toastyyy/contracts";
import { Inngest, referenceFunction } from "inngest";

export const inngest = new Inngest({ id: "toastyyy-brain" });

const hello = referenceFunction({
  appId: "toastyyy-hands",
  functionId: "hello",
  schemas: { data: helloSaidSchema },
});

export const sayHello = inngest.createFunction(
  { id: "say-hello", triggers: [helloSaid] },
  async ({ event, step }) => {
    return step.invoke("hands-hello", {
      function: hello,
      data: event.data,
    });
  },
);

export const functions = [sayHello];
