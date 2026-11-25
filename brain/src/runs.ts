import { env } from "cloudflare:workers";
import type { ToastProgress } from "./client.ts";

type RunRow = Omit<ToastProgress, "message"> & { message: string | null };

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

export function activeRun() {
  return env.DB.prepare(
    `SELECT request_id, stage, message FROM toast_runs
     WHERE stage NOT IN ('requested', 'done', 'denied', 'cancelled')
     ORDER BY requested_at DESC LIMIT 1`,
  ).first<RunRow>();
}

const PAST_RUNS = 20;

type PastRun = RunRow & { requested_at: string };

async function frameUrls(request_id: string) {
  const { objects } = await env.FRAMES.list({ prefix: `${request_id}/` });
  return objects.map(({ key }) => `/frames/${key}`);
}

export async function pastRuns() {
  const { results } = await env.DB.prepare(
    `SELECT request_id, stage, message, requested_at FROM toast_runs
     WHERE stage IN ('done', 'denied', 'cancelled')
     ORDER BY requested_at DESC LIMIT ?`,
  )
    .bind(PAST_RUNS)
    .all<PastRun>();
  return Promise.all(results.map(async (run) => ({ ...run, frames: await frameUrls(run.request_id) })));
}
