# Roastyyy

A coffee pot that needs three approvals before it brews: a silly demo of [Inngest](https://www.inngest.com) workflows, split between a Cloudflare Worker (brain) and a Python worker on the machine next to the coffee pot (hands). MIT licensed.

One brew run across both apps. Anyone can watch it, and only the owner can approve it. The owner taps **Request Coffee**, or `coffee-o-clock` asks at 7:00 every morning:

`brew.requested` → y1 human approval → in parallel: y2 🧑‍🍳 the Barista (agent, asks the `coffee-break` agent) and y3 🕵️ the Drip Detective (`drip-detective` agent) (take-photo in hands, 5 frames, batched verdict) → plug on (hands) → `brew.started` → sleep 30s → plug off (hands)

```
contracts/  Zod events via eventType(); gen.ts → contracts.schema.json → Pydantic
brain/      Hono on Workers: brew-coffee, coffee-o-clock, live view (Inngest Realtime), Web Push, owner routes, PWA in public/
hands/      uv project, Connect worker (app id roastyyy-hands): alexa-set-device, take-photo
```

## Brain

| Route | Who | Does |
|---|---|---|
| `GET /` | anyone | PWA shell (`public/`), live progress for the current run |
| `GET /viewer` | anyone | `{ owner, vapid_public_key }`, which tells the page whether to show buttons |
| `GET /realtime/token` | anyone | subscribe-only Realtime token for the `brew` channel |
| `GET /frames/:request_id/:n.jpg` | anyone | one webcam frame from R2 |
| `PUT /frames/:request_id/:n.jpg` | signed URL | hands uploads a frame; brain stores it in R2 and publishes it to the `frame` topic |
| `GET /login` | owner | sends signed-out visitors to voodoo, then back to `/` |
| `GET /mcp/callback` | owner | finishes the Google Calendar sign-in for `coffee-break`, then back to `/` |
| `POST /brew` | owner | `wantCoffee()` records the request and sends `brew.requested` |
| `POST /brew/:request_id/approve` | owner | sends `approval.granted` |
| `POST /brew/:request_id/reject` | owner | sends `approval.rejected`, which cancels the run |
| `POST /push/subscribe` | owner | stores a `PushSubscription` (`subscription.toJSON()`) in D1 |
| `DELETE /push/subscribe` | owner | `{ endpoint }` removes that subscription |

The browser never holds an Inngest key. Owner routes send events from the Worker.

`brew-coffee` is debounced 5s (2m timeout). `POST /brew` and `coffee-o-clock` share `wantCoffee()` in `brain/src/want-coffee.ts`. The route runs it directly; the function runs each piece as a step. `POST /brew` returns 429 while a brew from the last `BREW_PERIOD` (`8h` in prod, `1m` in `.dev.vars`) is requested, running or brewed. After y1, it runs the y2 and y3 branches with `Promise.all`. Each branch returns its failure reason instead of throwing, so the Drip Detective finishes even when the Barista says no. Once both settle, any failure denies the brew, and the denial lists every reason (no free time *and* no pot gets both roasts).

Progress is per step. Steps are `request`, `y1`, `y2`, `y3` and `brew`, each `pending`, `running`, `passed`, `failed` or `skipped`. `brew-coffee` publishes `{ request_id, step, status, message? }` to the `progress` topic of the `brew` channel. `message` is the Barista's reason for y2, the Drip Detective's `remark` for y3, or the error. The run's end goes to the `outcome` topic as `{ request_id, outcome: brewed | denied | cancelled, message? }`. D1 keeps one `brew_runs` row per run (`status`: `requested`, `running`, then the outcome) and one `brew_run_steps` row per step. Each write runs in its own step, before the publish, so replays don't rewrite old states. When a run ends, `recordOutcome` marks `running` steps `failed` with the reason and `pending` steps `skipped`, so a failure lands on the step that was running: a plug-on error fails `brew`, and a y1 timeout fails `y1`. `onFailure` and the reject route both use it.

On load the page subscribes, then fetches `GET /runs/active` (the newest `running` run and its steps) to restore a run in progress, for example after the calendar sign-in redirect. y2 and y3 sit side by side and spin together. Below the main card, "Past Pots" lists the last 20 finished runs from `GET /runs` (outcome, per-step ✓/✗ chips, message, and frames listed from R2 by `request_id/` prefix). It refreshes when a run finishes. Anyone can see it, same as live progress. `onFailure` publishes the error message, for example "Approval expired, coffee denied" after 10 minutes without approval.

### Coffee o'clock

`coffee-o-clock` has two triggers: cron `TZ=America/Los_Angeles 0 7 * * *` and the `roastyyy/coffee.wanted` event (for demos). It runs `check-brewed-recently` and returns `{ skipped }` if a brew from the last `BREW_PERIOD` exists. Otherwise it runs `record-requested` (makes the `request_id` and writes the run), `publish-request-passed`, and `brew-requested` (`step.sendEvent`). The run still waits 10 minutes for the owner's approval, so the push notification is what makes the 7:00 brew usable. Try it:

```sh
curl -X POST localhost:8288/e/test -H 'content-type: application/json' \
  -d '{"name":"roastyyy/coffee.wanted","data":{}}'
```

### Install and notifications

`public/` is an installable PWA: `manifest.webmanifest` (standalone, PNG icons 192/512), `apple-touch-icon.png` (180, iOS ignores SVG icons) and `sw.js`, which every page registers. The PNGs are rendered from `icon.svg`.

- **iPhone (iOS 16.4+):** open the site in Safari, tap Share → Add to Home Screen, then open Roastyyy from the home screen and sign in there (the installed app has its own cookies). Web Push only works in the installed app; in a Safari tab the owner sees a hint instead of the button.
- **Android:** Chrome offers Install, or use the menu's Add to Home screen. Notifications also work in a plain tab.

The owner taps **Enable Notifications** (the browser asks for permission on that tap), and the page posts the subscription to `POST /push/subscribe`. The button then reads **Turn Off Notifications**. On each load the page re-posts its subscription.

`brew-coffee` sends three notifications, each in its own step: `push-awaiting-approval` when y1 starts, `push-brewed` at the end, and `push-denied` (with the reason) in `onFailure`. Tapping one opens or focuses the app at `/`, which restores the current run so the owner can approve. A cancelled run sends nothing, because the owner cancelled it. `notifyOwner()` in `brain/src/push.ts` never throws: it returns `{ sent, gone, failed }` as the step output and logs failures, so a broken push can't retry or stall a run. A 404 or 410 from the push service deletes that subscription.

Pushes are built with [`@block65/webcrypto-web-push`](https://github.com/block65/webcrypto-web-push): WebCrypto only, so it runs on Workers, and it encrypts with `aes128gcm` (RFC 8291) and signs with the `vapid` scheme (RFC 8292), which Apple requires. VAPID: `VAPID_PUBLIC_KEY` (var), `VAPID_PRIVATE_KEY` (secret), `VAPID_SUBJECT` (var, `https://coffee.example.com`; Apple rejects `localhost` subjects, so dev uses it too). Subscriptions live in D1 table `push_subscriptions` (migration `0005`).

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

Make a local VAPID key pair with `pnpm --filter @roastyyy/brain -s vapid` and paste its two lines over the empty `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` in `brain/.dev.vars`. Then apply the D1 migrations:

```sh
(cd brain && npx wrangler d1 migrations apply toastyyy-mcp-tokens --local)
```

Restart `wrangler dev` after changing `.dev.vars`. Push needs a secure origin: `http://localhost:8787` counts on desktop, but a phone needs HTTPS (a deployed brain or a tunnel).

Fill in `ALEXA_EMAIL` and `CAMERA_NAME` in `hands/.env`, and log in to Alexa once before starting hands (see [Alexa](#alexa-hands) and [Webcam](#webcam-hands)).

## Run (three terminals)

```sh
npx inngest-cli@latest dev --no-discovery -u http://localhost:8787/api/inngest
(cd brain && pnpm dev)                                # wrangler dev on :8787
(cd hands && uv run python -m roastyyy_hands.main)    # Connect worker
```

1. Open http://localhost:8787 and click **Request Coffee**. The page shows "Requested", then "Approval 1 · Human approval" spinning once the 5s debounce ends.
2. Click **Yes I Want Coffee**. y2 and y3 spin side by side: the Barista consults the Coffee Break while the webcam takes 5 frames for the Drip Detective, and the page shows them. Then the coffee pot (the office lights, for now) turns on, then off after 30 seconds.
3. The `brew-coffee` trace in http://localhost:8288 shows `approval-y1-human`, the `barista` start and result, `sign-frame-uploads`, `approval-y3-drip-detective`, `take-photo`, `plug-on`, `brew-started`, `brewing`, `plug-off`, plus a `record-<step>-<status>` and `publish-<step>-<status>` pair per step change, `push-awaiting-approval` after y1 starts, and `record-brewed`/`publish-brewed`/`push-brewed` at the end (`record-denied`, `publish-denied` and `push-denied` in `onFailure`). The y2 and y3 spans overlap.

**Not Today, Roastyyy** cancels the run. If nobody answers for 10 minutes, the run fails, and the page shows "Approval expired, coffee denied".

If a run fails with `could not find function with ID: roastyyy-hands-alexa-set-device`, hands isn't connected. Start it, then request again.

`wrangler.jsonc` sets `dev.host` to `localhost:8787`. Without it, wrangler dev rewrites request URLs to the custom domain, and the Dev Server tries to call `http://coffee.example.com/api/inngest`.

## Alexa (hands)

`hands/alexa-set-device` turns Alexa smart-home devices on and off through [alexapy](https://gitlab.com/keatontaylor/alexapy). alexapy is an unofficial API, so Amazon can break it at any time. An unreachable device (unplugged, or offline in the Alexa app) fails right away without retries, and the brew step shows which device. Other Alexa errors retry. `brew-coffee` gives `plug-on` and `plug-off` 3m each, then fails the brew step with "Timed out waiting for invoked function to complete".

1. Put `ALEXA_EMAIL` in `hands/.env`, then log in once through your browser. Amazon blocks scripted logins, so alexapy proxies a real browser session, which also handles 2FA, captcha, and passkeys. Cookies are saved to `hands/.alexa/`, and the worker reuses them.
   ```sh
   cd hands
   uv run python -m roastyyy_hands.alexa login
   uv run python -m roastyyy_hands.alexa list           # your Alexa device names
   ```
2. Map `coffee` to your coffee pot plug's Alexa name in `hands/devices.toml`. It takes one name or a list.
3. Try it without Inngest: `uv run python -m roastyyy_hands.alexa on coffee`. Plugs work too, even though alexapy's only power call is `set_light_state`.
4. Try it through Inngest. Start the Dev Server and the worker (brain isn't needed), then send an event:
   ```sh
   curl -X POST localhost:8288/e/test -H 'content-type: application/json' \
     -d '{"name":"roastyyy/device.set","data":{"power":"on"}}'
   ```
   You can also send it from the Dev Server UI. `brew-coffee` invokes the same function with `step.invoke`.

`alexa-set-device` has concurrency 1 on the `"alexa"` key (env scope), so commands run one at a time. Sending and confirming happen inside one `set-power` step because concurrency limits running steps, not runs: a separate confirm step would let another command run in between.

## Webcam (hands)

`hands/take-photo` grabs frames with `ffmpeg` (AVFoundation) and uploads each one to a signed URL that brain made. Install ffmpeg on the hands machine with `brew install ffmpeg`.

1. Pick the camera that faces the coffee pot and put its name in `CAMERA_NAME` in `hands/.env`. Use the name, not an index: Continuity Camera puts an iPhone in the list, and indexes shift.
   ```sh
   cd hands
   uv run python -m roastyyy_hands.camera list
   uv run python -m roastyyy_hands.camera snap          # 5 frames into ./snaps/ to check framing
   ```
2. The first `snap` triggers macOS's camera prompt. Permission goes to the app that launched the process (Terminal, iTerm, …). Under launchd it has to be granted again.

One capture records 1280×720 at 30fps, drops the first second while auto-exposure settles, and keeps 5 frames at 4fps (about 80 KB each). It takes about 2s. Concurrency is 1 on the `"camera"` key.

How a frame gets from hands to the page:

1. `brew-coffee` signs 8 upload URLs (`sign-frame-uploads`: HMAC over `PUT <key> <expires>` with `FRAME_SECRET`, valid for 5 minutes) and invokes `take-photo`.
2. Hands PUTs each JPEG to brain. Brain writes it to R2 (`FRAMES` binding; `wrangler dev` emulates R2 locally) and publishes `{ request_id, key, url }` to the `frame` topic.
3. The page adds each frame to a filmstrip under the steps as it arrives.
4. Hands sends one `roastyyy/photo.captured { request_id, key }` per frame.

## The Drip Detective (y3) 🕵️

`gather-pot-evidence` batches `photo.captured` (max 5, the Inngest Cloud cap; 10s timeout, keyed on `request_id`), so one run sees all 5 frames. It asks the `drip-detective` agent with `dripDetective.start({ request_id, keys }).result()`. The agent reads the JPEGs from R2, hands them to the model as image blocks, and the model answers through a `file_verdict` tool, so the result is typed `{ pot, water, remark }`: `pot` is a coffee pot seated on the warming plate, `water` is water in the reservoir. A person facing the camera counts as development (a laptop webcam): the Drip Detective says so in `remark` and rules both true. `gather-pot-evidence` then sends `roastyyy/pot.verdict { request_id, pot, water, remark, frames }`.

`brew-coffee` starts the `approval-y3-drip-detective` wait (1m timeout) in parallel with the `take-photo` invoke, because a wait only catches events sent after it starts. No verdict, no pot, or no water fails y3 with the Drip Detective's remark and adds a roast to the denial, which `onFailure` shows on the page.

## The Barista (y2) 🧑‍🍳

`barista` is an agent that answers "should we brew coffee rn?". After y1, `brew-coffee` marks y2 `running` and calls `barista.start({ request_id, timezone }).result()`, in parallel with y3. The Barista has `discovery: { agents: [coffeeBreak] }`, so its model sees only `coffee-break`. It starts the Coffee Break with `start_agent`, ends its turn with `wait`, and reads the Coffee Break's answer from the `agent/finished` message in its inbox. It weighs that and the time of day (from the trigger's `ts`, so replays agree) and files `{ brew, reason }` with its `rule` tool. `brew: false` fails y2 with the reason, and the denial includes it. If the agent itself fails, y2 fails with its error. An unconnected calendar (`unknown`) doesn't block the brew.

`coffee-break` ⏰ checks whether there's time for coffee. It reads Google Calendar through Google's remote MCP server (`list_events` only, scope `calendar.events.readonly`) and answers `{ status: free | busy | unknown, busy_until?, reason }`. When it has no token, `onNeedsAuthorization` sends the owner a "Connect the Coffee Break's calendar" link on the page; the model never sees it.

## Regenerate contracts

```sh
pnpm gen
```

Commit `hands/roastyyy_hands/contracts.py` along with the schema change. `pnpm typecheck` runs `tsc` in `brain` and `contracts`.

## Known issues

### Spec divergences

- **Signed tokens dropped.** Approve and reject are owner-only routes, so links don't carry a signed token. `request_id` isn't a secret. A stale approval only matters while a run is waiting for that same `request_id`.
- **`request_id` is a UUID in the event data**, made by `wantCoffee()`. The spec uses the event ID.
- **Singleton dropped.** `brew-coffee` has only debounce and throttle, and no keys. Requests made mid-brew queue behind the throttle instead of being dropped. Throttle is global, not per user, because there's one owner.
- **Storage interface dropped.** Push subscriptions go straight to D1 (`push_subscriptions`), with no storage abstraction.
- **Voodoo auth** isn't in the spec. It's isolated in `brain/src/auth.ts`.
- **Realtime.** TS SDK v4 has Realtime built in (`inngest/realtime`). It uses only `fetch` and `WebSocket`, so it runs on Workers. Verified with the Dev Server: `step.realtime.publish` from `brew-coffee` and `inngest.realtime.publish` from routes. The page imports `subscribe` from `esm.sh/inngest@4.27.0/realtime`, so the live view depends on esm.sh. Brain runs the labs build (below), whose `inngest/realtime` JS is identical to 4.27.0's, so the page's version is left alone.
- **Some progress comes from routes, not `brew-coffee`.** `POST /brew` writes the run with `request` passed and the rest `pending`, and publishes it so the page responds during the 5s debounce. `POST /brew/:id/reject` records and publishes `cancelled` (the running step fails, the rest are skipped), because a cancelled run can't publish.
- **Frame uploads go through brain, not presigned R2 URLs.** Local `wrangler dev` has no S3 API, so brain signs its own `PUT /frames/...` URLs and writes through the R2 binding. Hands never holds bucket keys, and no S3 credentials exist anywhere.
- **`photo.captured` carries an R2 key, not a public URL.** A vision model can't fetch `localhost`, so the `drip-detective` agent will read the bytes from R2 itself. The batch stays small either way.
- **`take-photo` is triggered by `roastyyy/photo.requested`.** Python functions need a trigger. Nothing sends that event; brain invokes the function.

### Gaps

- **Labs SDK, patched.** Brain pins `inngest@4.26.3-agents.25` (the `agents` dist-tag) for `inngest/experimental/agents`. `patches/inngest@4.26.3-agents.25.patch` makes it run on Workers: thread state makes its boot ID on first use (workerd forbids `crypto.randomUUID()` at global scope), and `tool.mcp()` and its OAuth send `redirect: "manual"` and refuse any redirect (Workers rejects `redirect: "error"`). Both mirror [inngest-js#1877](https://github.com/inngest/inngest-js/pull/1877). Drop the patch and go back to `latest` once it ships.
- **`anthropic()` needs an explicit client on Workers.** Without `client`, it imports `@anthropic-ai/sdk` by a variable name, which wrangler doesn't bundle, so the model call fails with `No such module "@anthropic-ai/sdk"`. Pass `client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY })`.
- **Real Claude ran y1 → y2 only.** With `ANTHROPIC_API_KEY` from the shell (`CLOUDFLARE_INCLUDE_PROCESS_ENV=true wrangler dev --env-file .dev.vars`; wrangler skips process env when `.dev.vars` is loaded on its own), the Barista started `coffee-break`, the Coffee Break answered `unknown` with a sign-in link sent, and the Barista ruled brew. `drip-detective` has only run against a fake Anthropic server. Sonnet 5.5 rejects forced `toolChoice` (`any`/`tool`), so no agent sets it.
- **Google sign-in not completed yet.** Brain uses the author's `dash` OAuth client. Credentials and the redirect URI are set up, but nobody has clicked "Connect calendar" and finished the flow, so no real `list_events` call has run.
- **y2 tested only with scripted models.** The Barista → Coffee Break delegation, `brew: true` (continues to y3) and `brew: false` (roast on the page) ran against a fake Anthropic server. No real Google sign-in, real free/busy answer, or the Barista's 2m no-answer fallback has run.
- **One `inngest` copy, on purpose.** `contracts` pins the same labs version as brain. Two copies break `instanceof EventType`, and `brew-coffee` fails at `approval-y1-human` with `EventValidationError: Invalid trigger`.
- **Owner time zone comes from voodoo's `/me`.** `POST /brew` puts it on `brew.requested` as `timezone`, because agents run without the owner's cookie. `OWNER_BYPASS` and a missing value fall back to `America/Los_Angeles`. Only the Barista uses it; the Coffee Break still reasons in UTC.
- **Agent thread functions stay RUNNING** in the Dev Server after an agent finishes. That looks like normal SDK behaviour.
- **Per-step page not checked in a browser.** The side-by-side y2/y3 rows, spinners, detail lines and Past Pots chips were verified only through `/runs/active`, `/runs` and the Dev Server trace, not rendered.
- **Parallel `step.run`s show twice in the Dev Server trace.** In the y2/y3 fan-out, each `record-*`, `publish-*`, `sign-frame-uploads` and the Barista's `msg:…:send` appears as two completed spans with the same step ID, queued at the same moment. Every write is an idempotent upsert, publishes set state, and the agent message is deduplicated by its event ID (one `agent/message` stored), so nothing visible doubles. Not yet known whether the step bodies really ran twice or the Dev Server double-reports.
- **The `0003`, `0004` and `0005` migrations aren't applied remotely yet.** Run `wrangler d1 migrations apply toastyyy-mcp-tokens --remote` before deploying this brain.
- **Runs from before the `0003` migration have no step rows**, so Past Pots shows them without chips. The migration renames `stage` to `status` and maps `done` to `brewed`.
- **Calendar sign-in expires hourly.** Google issues refresh tokens only with `access_type=offline`. `tool.mcp()` can't add that parameter, and Google doesn't offer `offline_access`, so tokens can't refresh. Expect "Connect calendar" again after about an hour.
- **Calendar connect link is owner-only, twice over.** Only the owner's `/realtime/token` includes the `calendar` topic, and `/mcp/callback` is behind `requireOwner`. Google redirects back cross-site, so the voodoo cookie must be `SameSite=Lax` or `None`. With `Strict`, the callback bounces to login.
- **MCP tokens live in D1 (`DB`, table `mcp_oauth`), AES-GCM encrypted** with `MCP_TOKEN_KEY`, a random IV per write, and the row key as AAD. `compareAndSet` decrypts and compares, then runs `UPDATE … WHERE value = <old ciphertext>`, so a concurrent write of the same value counts as a conflict. Rotating `MCP_TOKEN_KEY` makes stored rows unreadable: clear the table and sign in again. Expired pending sign-ins are never deleted.
- **Calendar time zones.** `list_events` takes local times without an offset. The Coffee Break gets "now" in UTC and asks for a wide window, so free/busy near midnight may be off.
- **Calendar setup is manual.** Join the Google Workspace Developer Preview, enable `calendar-json.googleapis.com` and `calendarmcp.googleapis.com`, add the `calendar.events.readonly` scope to the consent screen (yourself as a test user), and create a Web OAuth client with "Use this client for an AI-powered agent" checked and redirect URIs `http://localhost:8787/mcp/callback` and `<BRAIN_URL>/mcp/callback`. Locally: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `MCP_TOKEN_KEY=$(openssl rand -base64 32)` in `.dev.vars`, then `npx wrangler d1 migrations apply toastyyy-mcp-tokens --local`.
- **Second `wrangler dev` syncs as 8787.** `dev.host` in `wrangler.jsonc` makes any `wrangler dev` advertise `localhost:8787`. Pass `--var INNGEST_SERVE_ORIGIN:http://localhost:<port>` when running a second one.
- **Frames are re-read from R2 on each replay of `drip-detective`.** They're read outside a step, so no frame bytes are saved as step output.
- **Deploy config is incomplete.** `OWNER_ID` is empty in `wrangler.jsonc`, so nobody is the owner in prod until it's set. `VOODOO_URL` is a guess (`https://auth.example.com`). Not deployed.
- **Storage keeps the Toastyyy names.** The worker is `roastyyy-brain` on `coffee.example.com`, but the R2 bucket (`roastyyy-frames`) and D1 database (`toastyyy-mcp-tokens`) predate the coffee rename.
- **Forks must change the domain.** `wrangler.jsonc` hard-codes the author's custom domain (`routes`, `BRAIN_URL`) and auth server (`VOODOO_URL`).
- **Late joiners lose frames and the calendar link.** `/runs/active` restores the steps and approve buttons, but frames and the calendar `connect_url` published before load aren't replayed.
- **Debounced and throttle-queued requests leave `requested` rows.** Every `POST /brew` writes a `brew_runs` row (plus five step rows), and the debounced-away ones stay at `requested` forever. `/runs` and `/runs/active` skip `requested`, so a reload during the 5s debounce shows nothing until the run reaches y1.
- **No reconnect.** The subscribe token expires after 60s. That's fine for connecting, but if the WebSocket drops, the page needs a reload.
- **Debounced requests flash.** Each `POST /brew` publishes `request` passed with its own `request_id`. Only the last one runs.
- **Brewing sleep is fixed at 3m**, including in dev.
- **Frames are never deleted.** Add an R2 lifecycle rule (say, 7 days) before deploying.
- **Deploying needs setup:** `wrangler r2 bucket create roastyyy-frames`, `wrangler d1 create toastyyy-mcp-tokens` (paste its id into `database_id`; the binding is `DB`, the database name predates `brew_runs`), `wrangler d1 migrations apply toastyyy-mcp-tokens --remote`, `wrangler secret put` for `FRAME_SECRET`, `ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_SECRET`, `MCP_TOKEN_KEY` and `VAPID_PRIVATE_KEY`, and `GOOGLE_CLIENT_ID` and `VAPID_PUBLIC_KEY` in `wrangler.jsonc` vars. Make a separate prod VAPID pair with `pnpm --filter @roastyyy/brain -s vapid`. Rotating it breaks every existing subscription: re-enable notifications on each device.
- **Roast path untested end to end.** `drip-detective` returned `pot: false` from a stand-in model and `pot.verdict` went out, but `brew-coffee`'s roast hasn't run against it.
- **Filmstrip not checked in a browser.** The upload, R2, realtime publish, and 8 `photo.captured` events were verified end to end against the Dev Server; the page rendering wasn't.
- **Event names are duplicated in Python.** `contracts.py` carries data models only, so `main.py` spells out `roastyyy/device.set`, `roastyyy/photo.requested`, and `roastyyy/photo.captured` by hand. A renamed event in `contracts/index.ts` won't fail anything in hands.
- **Auth cache never evicts.** `requireOwner` caches session lookups in a per-isolate `Map` and never deletes expired entries. Fine for one owner; not for real traffic.
- **Web Push untested on a real device.** Payload encryption was checked by decrypting a push locally (RFC 8291), and 404/410 cleanup against a stubbed push service. No real APNs, FCM or Mozilla delivery, iOS install, or `notificationclick` has run.
- **The cron brews every day.** `coffee-o-clock` asks at 7:00 even when nobody's home. Unanswered, it expires after 10 minutes and sends a denied notification.
- **Approve right after the push can miss.** `push-awaiting-approval` runs before `approval-y1-human` starts waiting. An approval in that gap is lost, same as the page's approve button during `publish-y1-running`.
- **Not built yet:** the CI check for a stale `contracts.py`, announce-coffee, and scorers.

### Carried over

- **Codegen input mode.** `gen.ts` uses `z.toJSONSchema(..., { io: "input" })`. Output mode adds `additionalProperties: false`, which makes Pydantic reject the `_inngest` key that invoke payloads carry.
- **Extra root model.** datamodel-codegen emits a `Contract` root model (a union of all contracts) next to the real models. It's harmless.
- **Fonts.** Whyte, Whyte Mono, and Circular aren't bundled, so the page falls back to Inter (Google Fonts).
- **Peer warning on install.** `pnpm install` warns that `@opentelemetry/sdk-trace` wants `@opentelemetry/api` <1.10.0 but finds 1.10.0. It comes from `inngest`'s own dependencies, not from this repo.
- **Coffee pot stand-in.** `devices.toml` maps `coffee` to the three Office bulbs until the coffee pot plug is connected.
- **Alexa login expiry.** The worker checks the cookies only at startup. If they expire while it's running, runs fail with a login error until you run `alexa login` again.
