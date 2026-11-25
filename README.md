# Toastyyy

A toaster that needs three approvals before it toasts: a silly demo of [Inngest](https://www.inngest.com) workflows, split between a Cloudflare Worker (brain) and a Python worker on the machine next to the toaster (hands). MIT licensed.

One toast run across both apps. Anyone can watch it, and only the owner can approve it:

`toast.requested` → y1 human approval → y2 toast oracle (agent, asks the calendar-clerk agent) → y3 bread forensics (bread-inspector agent) (take-photo in hands, 8 frames, batched verdict) → plug on (hands) → `toast.started` → sleep 3m → plug off (hands)

```
contracts/  Zod events via eventType(); gen.ts → contracts.schema.json → Pydantic
brain/      Hono on Workers: make-toast, live view (Inngest Realtime), owner routes, PWA shell in public/
hands/      uv project, Connect worker (app id toastyyy-hands): alexa-set-device, take-photo
```

## Brain

| Route | Who | Does |
|---|---|---|
| `GET /` | anyone | PWA shell (`public/`), live progress for the current run |
| `GET /viewer` | anyone | `{ owner }`, which tells the page whether to show buttons |
| `GET /realtime/token` | anyone | subscribe-only Realtime token for the `toast` channel |
| `GET /frames/:request_id/:n.jpg` | anyone | one webcam frame from R2 |
| `PUT /frames/:request_id/:n.jpg` | signed URL | hands uploads a frame; brain stores it in R2 and publishes it to the `frame` topic |
| `GET /login` | owner | sends signed-out visitors to voodoo, then back to `/` |
| `GET /mcp/callback` | owner | finishes the Google Calendar sign-in for `calendar-clerk`, then back to `/` |
| `POST /toast` | owner | `requestToast()` sends `toast.requested` |
| `POST /toast/:request_id/approve` | owner | sends `approval.granted` |
| `POST /toast/:request_id/reject` | owner | sends `approval.rejected`, which cancels the run |

The browser never holds an Inngest key. Owner routes send events from the Worker.

`make-toast` is debounced 5s (2m timeout) and throttled to 1 per `TOAST_PERIOD` (`8h` in prod, `1m` in `.dev.vars`). It publishes each stage to the `toast` channel and records it in the D1 `toast_runs` table (one row per `request_id`), each write in its own step so replays don't rewrite old stages. On load the page subscribes, then fetches `GET /runs/active` to pick up a run past `requested` and not yet finished, for example after the calendar sign-in redirect. Below the main card, "Past seshes" lists the last 20 finished runs from `GET /runs` (outcome, message, and frames listed from R2 by `request_id/` prefix). It refreshes when a run finishes. Anyone can see it, same as live progress. `onFailure` publishes the error message, for example "Approval expired, toast denied" after 10 minutes without approval.

### Auth

Voodoo is the author's own auth server. All of it lives in `brain/src/auth.ts`. `requireOwner` forwards the `voodoo_session` cookie to `${VOODOO_URL}/me` (5s timeout, 503 when voodoo is down, positive results cached 60s), then requires `id == OWNER_ID`. It returns 401 when signed out and 403 for anyone else. To use a different auth provider in a fork, rewrite `identify()` in that file. Nothing else imports voodoo.

`OWNER_BYPASS=1` in `.dev.vars` skips the check locally. Remove it to test the non-owner view: you'll see progress but no buttons.

## Setup

Needs Node ≥22.12, pnpm (`corepack enable` picks the pinned version), and [uv](https://docs.astral.sh/uv/). Hands runs on macOS and needs `ffmpeg` (`brew install ffmpeg`), an Amazon Alexa account, and a webcam.

```sh
pnpm install
(cd hands && uv sync)
cp brain/.dev.vars.example brain/.dev.vars
cp hands/.env.example hands/.env
```

Fill in `ALEXA_EMAIL` and `CAMERA_NAME` in `hands/.env`, and log in to Alexa once before starting hands (see [Alexa](#alexa-hands) and [Webcam](#webcam-hands)).

## Run (three terminals)

```sh
npx inngest-cli@latest dev --no-discovery -u http://localhost:8787/api/inngest
(cd brain && pnpm dev)                                # wrangler dev on :8787
(cd hands && uv run python -m toastyyy_hands.main)    # Connect worker
```

1. Open http://localhost:8787 and click **Request Toast**. The page shows "Requested", then "y1 · Human approval" once the 5s debounce ends.
2. Click **Yes I Want Toast**. The webcam takes 8 frames for bread forensics, and the page shows them. Then the toaster (the office lights, for now) turns on, then off after 3 minutes.
3. The `make-toast` trace in http://localhost:8288 shows `approval-y1-human`, the `toast-oracle` start and result, `sign-frame-uploads`, `approval-y3-bread-forensics`, `take-photo`, `plug-on`, `toast-started`, `toasting`, `plug-off`, plus a `record-<stage>` and `publish-<stage>` step per stage (`record-denied` and `publish-denied` in `onFailure`).

**Not Today, Toastyyy** cancels the run. If nobody answers for 10 minutes, the run fails, and the page shows "Approval expired, toast denied".

If a run fails with `could not find function with ID: toastyyy-hands-alexa-set-device`, hands isn't connected. Start it, then request again.

`wrangler.jsonc` sets `dev.host` to `localhost:8787`. Without it, wrangler dev rewrites request URLs to the custom domain, and the Dev Server tries to call `http://coffee.example.com/api/inngest`.

## Alexa (hands)

`hands/alexa-set-device` turns Alexa smart-home devices on and off through [alexapy](https://gitlab.com/keatontaylor/alexapy). alexapy is an unofficial API, so Amazon can break it at any time.

1. Put `ALEXA_EMAIL` in `hands/.env`, then log in once through your browser. Amazon blocks scripted logins, so alexapy proxies a real browser session, which also handles 2FA, captcha, and passkeys. Cookies are saved to `hands/.alexa/`, and the worker reuses them.
   ```sh
   cd hands
   uv run python -m toastyyy_hands.alexa login
   uv run python -m toastyyy_hands.alexa list           # your Alexa device names
   ```
2. Map brain's device names to your Alexa names in `hands/devices.toml`. Each entry is one name or a list.
3. Try it without Inngest: `uv run python -m toastyyy_hands.alexa on toaster`. Plugs work too, even though alexapy's only power call is `set_light_state`.
4. Try it through Inngest. Start the Dev Server and the worker (brain isn't needed), then send an event:
   ```sh
   curl -X POST localhost:8288/e/test -H 'content-type: application/json' \
     -d '{"name":"toastyyy/device.set","data":{"device":"toaster","power":"on"}}'
   ```
   You can also send it from the Dev Server UI. `make-toast` invokes the same function with `step.invoke`.

`alexa-set-device` has concurrency 1 on the `"alexa"` key (env scope), so commands run one at a time. Sending and confirming happen inside one `set-power` step because concurrency limits running steps, not runs: a separate confirm step would let another command run in between. It also gives `toaster` priority over `coffee`.

## Webcam (hands)

`hands/take-photo` grabs frames with `ffmpeg` (AVFoundation) and uploads each one to a signed URL that brain made. Install ffmpeg on the hands machine with `brew install ffmpeg`.

1. Pick the camera that faces the toaster and put its name in `CAMERA_NAME` in `hands/.env`. Use the name, not an index: Continuity Camera puts an iPhone in the list, and indexes shift.
   ```sh
   cd hands
   uv run python -m toastyyy_hands.camera list
   uv run python -m toastyyy_hands.camera snap          # 8 frames into ./snaps/ to check framing
   ```
2. The first `snap` triggers macOS's camera prompt. Permission goes to the app that launched the process (Terminal, iTerm, …). Under launchd it has to be granted again.

One capture records 1280×720 at 30fps, drops the first second while auto-exposure settles, and keeps 8 frames at 4fps (about 80 KB each). It takes about 3s. Concurrency is 1 on the `"camera"` key.

How a frame gets from hands to the page:

1. `make-toast` signs 8 upload URLs (`sign-frame-uploads`: HMAC over `PUT <key> <expires>` with `FRAME_SECRET`, valid for 5 minutes) and invokes `take-photo`.
2. Hands PUTs each JPEG to brain. Brain writes it to R2 (`FRAMES` binding; `wrangler dev` emulates R2 locally) and publishes `{ request_id, key, url }` to the `frame` topic.
3. The page adds each frame to a filmstrip under the stages as it arrives.
4. Hands sends one `toastyyy/photo.captured { request_id, key }` per frame.

## Bread forensics (y3)

`bread-forensics` batches `photo.captured` (max 8, 10s timeout, keyed on `request_id`), so one run sees all 8 frames. It asks the `bread-inspector` agent with `breadInspector.start({ request_id, keys }).result()`. The agent reads the JPEGs from R2, hands them to the model as image blocks, and the model answers through a `file_verdict` tool, so the result is typed `{ bread, lever_down, remark }`. A person facing the camera counts as development (a laptop webcam): the inspector says so in `remark` and rules both true. `bread-forensics` then sends `toastyyy/bread.verdict { request_id, bread, lever_down, remark, frames }`.

`make-toast` starts the `approval-y3-bread-forensics` wait (1m timeout) in parallel with the `take-photo` invoke, because a wait only catches events sent after it starts. No verdict, no bread, or lever up throws `NonRetriableError` with a roast, and `onFailure` shows it on the page.

## Toast oracle (y2)

`toast-oracle` is an agent that answers "should we make toast rn?". After y1, `make-toast` publishes `deliberating` and calls `toastOracle.start({ request_id }).result()`. The oracle has `discovery: { agents: [calendarClerk] }`, so its model sees only `calendar-clerk`. It starts the clerk with `start_agent`, ends its turn with `wait`, and reads the clerk's answer from the `agent/finished` message in its inbox. It weighs that and the time of day (from the trigger's `ts`, so replays agree) and files `{ toast, reason }` with its `rule` tool. `toast: false` throws `NonRetriableError(reason)`, and the page shows the reason. An unconnected calendar (`unknown`) doesn't block toast.

`calendar-clerk` reads Google Calendar through Google's remote MCP server (`list_events` only, scope `calendar.events.readonly`) and answers `{ status: free | busy | unknown, busy_until?, reason }`. When it has no token, `onNeedsAuthorization` sends the owner a "Connect calendar" link on the page; the model never sees it.

## Regenerate contracts

```sh
pnpm gen
```

Commit `hands/toastyyy_hands/contracts.py` along with the schema change. `pnpm typecheck` runs `tsc` in `brain` and `contracts`.

## Known issues

### Spec divergences

- **Signed tokens dropped.** Approve and reject are owner-only routes, so links don't carry a signed token. `request_id` isn't a secret. A stale approval only matters while a run is waiting for that same `request_id`.
- **`request_id` is a UUID in the event data**, made by `requestToast()`. The spec uses the event ID.
- **Singleton dropped.** `make-toast` has only debounce and throttle, and no keys. Requests made mid-toast queue behind the throttle instead of being dropped. Throttle is global, not per user, because there's one owner.
- **Storage interface dropped.** Nothing is stored yet. Push subscriptions will need it.
- **Voodoo auth** isn't in the spec. It's isolated in `brain/src/auth.ts`.
- **Realtime.** TS SDK v4 has Realtime built in (`inngest/realtime`). It uses only `fetch` and `WebSocket`, so it runs on Workers. Verified with the Dev Server: `step.realtime.publish` from `make-toast` and `inngest.realtime.publish` from routes. The page imports `subscribe` from `esm.sh/inngest@4.27.0/realtime`, so the live view depends on esm.sh. Brain runs the labs build (below), whose `inngest/realtime` JS is identical to 4.27.0's, so the page's version is left alone.
- **Two stages come from routes, not `make-toast`.** `POST /toast` publishes `requested` so the page responds during the 5s debounce. `POST /toast/:id/reject` publishes `cancelled`, because a cancelled run can't publish.
- **Frame uploads go through brain, not presigned R2 URLs.** Local `wrangler dev` has no S3 API, so brain signs its own `PUT /frames/...` URLs and writes through the R2 binding. Hands never holds bucket keys, and no S3 credentials exist anywhere.
- **`photo.captured` carries an R2 key, not a public URL.** A vision model can't fetch `localhost`, so `bread-forensics` will read the bytes from R2 itself. The batch stays small either way.
- **`take-photo` is triggered by `toastyyy/photo.requested`.** Python functions need a trigger. Nothing sends that event; brain invokes the function.
- **Open question: priority.** The spec's Day 10 keys priority on `event.data.approvals >= 3`. Approvals aren't tracked, so `alexa-set-device` keys on `event.data.device == 'toaster'` instead. Decide which one to keep.

### Gaps

- **Labs SDK, patched.** Brain pins `inngest@4.26.3-agents.25` (the `agents` dist-tag) for `inngest/experimental/agents`. `patches/inngest@4.26.3-agents.25.patch` makes it run on Workers: thread state makes its boot ID on first use (workerd forbids `crypto.randomUUID()` at global scope), and `tool.mcp()` and its OAuth send `redirect: "manual"` and refuse any redirect (Workers rejects `redirect: "error"`). Both mirror [inngest-js#1877](https://github.com/inngest/inngest-js/pull/1877). Drop the patch and go back to `latest` once it ships.
- **`anthropic()` needs an explicit client on Workers.** Without `client`, it imports `@anthropic-ai/sdk` by a variable name, which wrangler doesn't bundle, so the model call fails with `No such module "@anthropic-ai/sdk"`. Pass `client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY })`.
- **Real Claude ran y1 → y2 only.** With `ANTHROPIC_API_KEY` from the shell (`CLOUDFLARE_INCLUDE_PROCESS_ENV=true wrangler dev --env-file .dev.vars`; wrangler skips process env when `.dev.vars` is loaded on its own), the oracle started calendar-clerk, the clerk answered `unknown` with a sign-in link sent, and the oracle ruled toast. `bread-inspector` has only run against a fake Anthropic server. Sonnet 5.5 rejects forced `toolChoice` (`any`/`tool`), so no agent sets it.
- **Google sign-in not completed yet.** Brain uses the author's `dash` OAuth client. Credentials and the redirect URI are set up, but nobody has clicked "Connect calendar" and finished the flow, so no real `list_events` call has run.
- **y2 tested only with scripted models.** The oracle → clerk delegation, `toast: true` (continues to y3) and `toast: false` (roast on the page) ran against a fake Anthropic server. No real Google sign-in, real free/busy answer, or the oracle's 2m no-answer fallback has run.
- **One `inngest` copy, on purpose.** `contracts` pins the same labs version as brain. Two copies break `instanceof EventType`, and `make-toast` fails at `approval-y1-human` with `EventValidationError: Invalid trigger`.
- **Owner time zone comes from voodoo's `/me`.** `POST /toast` puts it on `toast.requested` as `timezone`, because agents run without the owner's cookie. `OWNER_BYPASS` and a missing value fall back to `America/Los_Angeles`. Only the oracle uses it; calendar-clerk still reasons in UTC.
- **Agent thread functions stay RUNNING** in the Dev Server after an agent finishes. That looks like normal SDK behaviour.
- **`deliberating` row not checked in a browser.**
- **Calendar sign-in expires hourly.** Google issues refresh tokens only with `access_type=offline`. `tool.mcp()` can't add that parameter, and Google doesn't offer `offline_access`, so tokens can't refresh. Expect "Connect calendar" again after about an hour.
- **Calendar connect link is owner-only, twice over.** Only the owner's `/realtime/token` includes the `calendar` topic, and `/mcp/callback` is behind `requireOwner`. Google redirects back cross-site, so the voodoo cookie must be `SameSite=Lax` or `None`. With `Strict`, the callback bounces to login.
- **MCP tokens live in D1 (`DB`, table `mcp_oauth`), AES-GCM encrypted** with `MCP_TOKEN_KEY`, a random IV per write, and the row key as AAD. `compareAndSet` decrypts and compares, then runs `UPDATE … WHERE value = <old ciphertext>`, so a concurrent write of the same value counts as a conflict. Rotating `MCP_TOKEN_KEY` makes stored rows unreadable: clear the table and sign in again. Expired pending sign-ins are never deleted.
- **Calendar time zones.** `list_events` takes local times without an offset. The clerk gets "now" in UTC and asks for a wide window, so free/busy near midnight may be off.
- **Calendar setup is manual.** Join the Google Workspace Developer Preview, enable `calendar-json.googleapis.com` and `calendarmcp.googleapis.com`, add the `calendar.events.readonly` scope to the consent screen (yourself as a test user), and create a Web OAuth client with "Use this client for an AI-powered agent" checked and redirect URIs `http://localhost:8787/mcp/callback` and `<BRAIN_URL>/mcp/callback`. Locally: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `MCP_TOKEN_KEY=$(openssl rand -base64 32)` in `.dev.vars`, then `npx wrangler d1 migrations apply toastyyy-mcp-tokens --local`.
- **Second `wrangler dev` syncs as 8787.** `dev.host` in `wrangler.jsonc` makes any `wrangler dev` advertise `localhost:8787`. Pass `--var INNGEST_SERVE_ORIGIN:http://localhost:<port>` when running a second one.
- **Frames are re-read from R2 on each replay of `bread-inspector`.** They're read outside a step, so no frame bytes are saved as step output.
- **Deploy config is incomplete.** `OWNER_ID` is empty in `wrangler.jsonc`, so nobody is the owner in prod until it's set. `VOODOO_URL` is a guess (`https://auth.example.com`). Not deployed.
- **Forks must change the domain.** `wrangler.jsonc` hard-codes the author's custom domain (`routes`, `BRAIN_URL`) and auth server (`VOODOO_URL`).
- **Late joiners lose frames and the calendar link.** `/runs/active` restores the stage and approve buttons, but frames and the calendar `connect_url` published before load aren't replayed.
- **Debounced and throttle-queued requests leave `requested` rows.** Every `POST /toast` writes a `toast_runs` row, and the debounced-away ones stay at `requested` forever. `/runs` and `/runs/active` skip `requested`, so a reload during the 5s debounce shows nothing until the run reaches y1.
- **No reconnect.** The subscribe token expires after 60s. That's fine for connecting, but if the WebSocket drops, the page needs a reload.
- **Debounced requests flash.** Each `POST /toast` publishes `requested` with its own `request_id`. Only the last one runs.
- **Toasting sleep is fixed at 3m**, including in dev.
- **Frames are never deleted.** Add an R2 lifecycle rule (say, 7 days) before deploying.
- **Deploying needs setup:** `wrangler r2 bucket create toastyyy-frames`, `wrangler d1 create toastyyy-mcp-tokens` (paste its id into `database_id`; the binding is `DB`, the database name predates `toast_runs`), `wrangler d1 migrations apply toastyyy-mcp-tokens --remote`, `wrangler secret put` for `FRAME_SECRET`, `ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_SECRET` and `MCP_TOKEN_KEY`, and `GOOGLE_CLIENT_ID` in `wrangler.jsonc` vars.
- **Roast path untested end to end.** `bread-inspector` returned `bread: false` from a stand-in model and `bread.verdict` went out, but `make-toast`'s roast hasn't run against it.
- **Filmstrip not checked in a browser.** The upload, R2, realtime publish, and 8 `photo.captured` events were verified end to end against the Dev Server; the page rendering wasn't.
- **Event names are duplicated in Python.** `contracts.py` carries data models only, so `main.py` spells out `toastyyy/device.set`, `toastyyy/photo.requested`, and `toastyyy/photo.captured` by hand. A renamed event in `contracts/index.ts` won't fail anything in hands.
- **Auth cache never evicts.** `requireOwner` caches session lookups in a per-isolate `Map` and never deletes expired entries. Fine for one owner; not for real traffic.
- **Not built yet:** the CI check for a stale `contracts.py`, web push and the service worker, check-coffee, announce-toast, scorers, and the toast-o-clock cron.

### Carried over

- **Codegen input mode.** `gen.ts` uses `z.toJSONSchema(..., { io: "input" })`. Output mode adds `additionalProperties: false`, which makes Pydantic reject the `_inngest` key that invoke payloads carry.
- **Extra root model.** datamodel-codegen emits a `Contract` root model (a union of all contracts) next to the real models. It's harmless.
- **Fonts.** Whyte, Whyte Mono, and Circular aren't bundled, so the page falls back to Inter (Google Fonts).
- **Peer warning on install.** `pnpm install` warns that `@opentelemetry/sdk-trace` wants `@opentelemetry/api` <1.10.0 but finds 1.10.0. It comes from `inngest`'s own dependencies, not from this repo.
- **Toaster stand-in.** `devices.toml` maps `toaster` to the three Office bulbs until the toaster plug is connected. `coffee` is mapped to `Second plug`, which is a guess.
- **Alexa login expiry.** The worker checks the cookies only at startup. If they expire while it's running, runs fail with a login error until you run `alexa login` again.
- **Priority untested.** The `toaster` > `coffee` priority hasn't been exercised with a real backlog yet.
