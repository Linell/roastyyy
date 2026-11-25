import { env } from "cloudflare:workers";
import type { ToastProgress } from "./client.ts";

export async function recordProgress({ request_id, stage, message }: ToastProgress) {
  await env.DB.prepare(
    `INSERT INTO toast_runs (request_id, stage, message) VALUES (?, ?, ?)
     ON CONFLICT (request_id) DO UPDATE SET
       stage = excluded.stage,
       message = excluded.message,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  )
    .bind(request_id, stage, message ?? null)
    .run();
}

export function latestRun() {
  return env.DB.prepare(
    "SELECT request_id, stage, message FROM toast_runs ORDER BY requested_at DESC LIMIT 1",
  ).first<ToastProgress>();
}
