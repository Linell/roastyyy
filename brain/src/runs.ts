import { env } from "cloudflare:workers";
import { brewSteps, type BrewOutcome, type BrewProgress } from "./client.ts";

const now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

type StepRow = Omit<BrewProgress, "request_id" | "message"> & { message: string | null };

type RunStatus = "requested" | "running" | BrewOutcome["outcome"];

type RunRow = { request_id: string; status: RunStatus; message: string | null };

function upsertStep({ request_id, step, status, message }: BrewProgress) {
  return env.DB.prepare(
    `INSERT INTO brew_run_steps (request_id, step, status, message) VALUES (?, ?, ?, ?)
     ON CONFLICT (request_id, step) DO UPDATE SET
       status = excluded.status,
       message = excluded.message,
       updated_at = ${now}`,
  ).bind(request_id, step, status, message ?? null);
}

function upsertRun(request_id: string, status: RunStatus, message: string | null = null) {
  return env.DB.prepare(
    `INSERT INTO brew_runs (request_id, status, message) VALUES (?, ?, ?)
     ON CONFLICT (request_id) DO UPDATE SET
       status = excluded.status,
       message = excluded.message,
       updated_at = ${now}
     WHERE status IN ('requested', 'running')`,
  ).bind(request_id, status, message);
}

export async function recordRequested(request_id: string) {
  await env.DB.batch([
    upsertRun(request_id, "requested"),
    ...brewSteps.map((step) => upsertStep({ request_id, step, status: step === "request" ? "passed" : "pending" })),
  ]);
}

export async function recordStep(progress: BrewProgress) {
  await env.DB.batch([
    upsertStep(progress),
    env.DB.prepare(
      `INSERT INTO brew_runs (request_id, status) VALUES (?, 'running')
       ON CONFLICT (request_id) DO UPDATE SET status = 'running', updated_at = ${now}
       WHERE status = 'requested'`,
    ).bind(progress.request_id),
  ]);
}

export async function recordOutcome({ request_id, outcome, message }: BrewOutcome): Promise<BrewProgress[]> {
  const [failed, skipped] = await env.DB.batch<StepRow>([
    env.DB.prepare(
      `UPDATE brew_run_steps SET status = 'failed', message = ?, updated_at = ${now}
       WHERE request_id = ? AND status = 'running' RETURNING step, status, message`,
    ).bind(message ?? null, request_id),
    env.DB.prepare(
      `UPDATE brew_run_steps SET status = 'skipped', updated_at = ${now}
       WHERE request_id = ? AND status = 'pending' RETURNING step, status, message`,
    ).bind(request_id),
    upsertRun(request_id, outcome, message),
  ]);
  return [...failed.results, ...skipped.results].map(({ step, status, message }) => ({
    request_id,
    step,
    status,
    ...(message !== null && { message }),
  }));
}

async function stepsOf(request_ids: string[]) {
  const byRun = new Map<string, StepRow[]>(request_ids.map((id) => [id, []]));
  if (request_ids.length === 0) return byRun;
  const { results } = await env.DB.prepare(
    `SELECT request_id, step, status, message FROM brew_run_steps
     WHERE request_id IN (${request_ids.map(() => "?").join(", ")})`,
  )
    .bind(...request_ids)
    .all<StepRow & { request_id: string }>();
  for (const { request_id, ...row } of results) byRun.get(request_id)?.push(row);
  for (const rows of byRun.values()) rows.sort((a, b) => brewSteps.indexOf(a.step) - brewSteps.indexOf(b.step));
  return byRun;
}

const FRESH_REQUEST_SECONDS = 180;

const SECONDS_PER = { s: 1, m: 60, h: 3600, d: 86400 } as const;

function seconds(period: Cloudflare.Env["BREW_PERIOD"]) {
  const unit = period.slice(-1) as keyof typeof SECONDS_PER;
  return Number(period.slice(0, -1)) * SECONDS_PER[unit];
}

export async function brewedRecently(period: Cloudflare.Env["BREW_PERIOD"]) {
  const run = await env.DB.prepare(
    `SELECT 1 FROM brew_runs
     WHERE status IN ('requested', 'running', 'brewed')
       AND requested_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)
     LIMIT 1`,
  )
    .bind(`-${seconds(period)} seconds`)
    .first();
  return run !== null;
}

export async function activeRun() {
  const run = await env.DB.prepare(
    `SELECT request_id, status, message FROM brew_runs
     WHERE status = 'running'
        OR (status = 'requested' AND requested_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-${FRESH_REQUEST_SECONDS} seconds'))
     ORDER BY requested_at DESC LIMIT 1`,
  ).first<RunRow>();
  if (!run) return null;
  const steps = await stepsOf([run.request_id]);
  return { ...run, steps: steps.get(run.request_id) ?? [] };
}

const PAST_RUNS = 20;

async function frameUrls(request_id: string) {
  const { objects } = await env.FRAMES.list({ prefix: `${request_id}/` });
  return objects.map(({ key }) => `/frames/${key}`);
}

export async function pastRuns() {
  const { results } = await env.DB.prepare(
    `SELECT request_id, status, message, requested_at FROM brew_runs
     WHERE status IN ('brewed', 'denied', 'cancelled')
     ORDER BY requested_at DESC LIMIT ?`,
  )
    .bind(PAST_RUNS)
    .all<RunRow & { requested_at: string }>();
  const steps = await stepsOf(results.map((run) => run.request_id));
  return Promise.all(
    results.map(async (run) => ({
      ...run,
      steps: steps.get(run.request_id) ?? [],
      frames: await frameUrls(run.request_id),
    })),
  );
}
