import { helloSaid } from "@toastyyy/contracts";
import { Hono } from "hono";
import { serve } from "inngest/hono";
import { functions, inngest } from "./inngest.ts";
import { page } from "./page.ts";

const app = new Hono();

app.get("/", (c) => c.html(page));

// The browser never holds an Inngest key: it POSTs here and the Worker sends the event.
app.post("/hello", async (c) => {
  const { ids } = await inngest.send(helloSaid.create({ name: "friend" }));
  return c.json({ id: ids[0] });
});

app.on(["GET", "PUT", "POST"], "/api/inngest", serve({ client: inngest, functions }));

export default app;
