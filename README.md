# Roastyyy

A coffee pot that needs three approvals before it brews: a silly demo of [Inngest](https://www.inngest.com) workflows, split between a Cloudflare Worker (brain) and a Python worker on the machine next to the coffee pot (hands). MIT licensed.

One brew run across both apps. Anyone can watch it and approve it. Someone taps **Request Coffee**, or `coffee-o-clock` asks at 7:00 every morning:

`brew.requested` → y1 human approval → in parallel: y2 🧑‍🍳 the Barista (agent, asks the `coffee-break` agent) and y3 🕵️ the Drip Detective (`drip-detective` agent) (take-photo in hands, 5 frames, batched verdict) → plug on (hands) → `brew.started` → brew for 30s (the plug stays on)

```
contracts/  Zod events via eventType(); gen.ts → contracts.schema.json → Pydantic
brain/      Hono on Workers: brew-coffee, coffee-o-clock, live view (Inngest Realtime), Web Push, PWA in public/
hands/      uv project, Connect worker (app id roastyyy-hands): alexa-set-device, take-photo
```

## Brain

| Route | Who | Does |
|---|---|---|
| `GET /` | anyone | PWA shell (`public/`), live progress for the current run |
| `GET /viewer` | anyone | `{ vapid_public_key }` |
| `GET /realtime/token` | anyone | subscribe-only Realtime token for the `brew` channel |
| `GET /frames/:request_id/:n.jpg` | anyone | one webcam frame from R2 |
| `PUT /frames/:request_id/:n.jpg` | signed URL | hands uploads a frame; brain stores it in R2 and publishes it to the `frame` topic |
| `GET /mcp/callback` | anyone | finishes the Google Calendar sign-in for `coffee-break`, then back to `/` |
| `POST /brew` | anyone | `wantCoffee()` records the request and sends `brew.requested` |
| `POST /brew/:request_id/approve` | anyone | sends `approval.granted` |
| `POST /brew/:request_id/reject` | anyone | sends `approval.rejected`, which cancels the run |
| `POST /push/subscribe` | anyone | stores a `PushSubscription` (`subscription.toJSON()`) in D1 |
| `DELETE /push/subscribe` | anyone | `{ endpoint }` removes that subscription |

The browser never holds an Inngest key. Routes send events from the Worker.

`brew-coffee` is debounced 5s (2m timeout). `POST /brew` and `coffee-o-clock` share `wantCoffee()` in `brain/src/want-coffee.ts`. The route runs it directly; the function runs each piece as a step. `POST /brew` returns 429 while a brew from the last `BREW_PERIOD` (`8h` in prod, `1m` in `.dev.vars`) is requested, running or brewed. After y1, it runs the y2 and y3 branches with `Promise.all`. Each branch returns its failure reason instead of throwing, so the Drip Detective finishes even when the Barista says no. Once both settle, any failure denies the brew, and the denial lists every reason (no free time *and* no pot gets both roasts).

Progress is per step. Steps are `request`, `y1`, `y2`, `y3` and `brew`, each `pending`, `running`, `passed`, `failed` or `skipped`. `brew-coffee` publishes `{ request_id, step, status, message? }` to the `progress` topic of the `brew` channel. `message` is the Barista's reason for y2, the Drip Detective's `remark` for y3, or the error. The run's end goes to the `outcome` topic as `{ request_id, outcome: brewed | denied | cancelled, message? }`. D1 keeps one `brew_runs` row per run (`status`: `requested`, `running`, then the outcome) and one `brew_run_steps` row per step. Each write runs in its own step, before the publish, so replays don't rewrite old states. When a run ends, `recordOutcome` marks `running` steps `failed` with the reason and `pending` steps `skipped`, so a failure lands on the step that was running: a plug-on error fails `brew`, and a y1 timeout fails `y1`. `onFailure` and the reject route both use it.

On load the page subscribes, then fetches `GET /runs/active` (the newest `running` run and its steps) to restore a run in progress, for example after the calendar sign-in redirect. y2 and y3 sit side by side and spin together. Below the main card, "Past Pots" lists the last 20 finished runs from `GET /runs` (outcome, per-step ✓/✗ chips, message, and frames listed from R2 by `request_id/` prefix). It refreshes when a run finishes. Anyone can see it, same as live progress. `onFailure` publishes the error message, for example "Approval expired, brew denied" after 10 minutes without approval.

### Coffee o'clock

`coffee-o-clock` has two triggers: cron `TZ=America/Los_Angeles 0 7 * * *` and the `roastyyy/coffee.wanted` event (for demos). It runs `check-brewed-recently` and returns `{ skipped }` if a brew from the last `BREW_PERIOD` exists. Otherwise it runs `record-requested` (makes the `request_id` and writes the run), `publish-request-passed`, and `brew-requested` (`step.sendEvent`). The run still waits 10 minutes for the owner's approval, so the push notification is what makes the 7:00 brew usable. Try it:

```sh
curl -X POST localhost:8288/e/test -H 'content-type: application/json' \
  -d '{"name":"roastyyy/coffee.wanted","data":{}}'
```

### Install and notifications

`public/` is an installable PWA: `manifest.webmanifest` (standalone, PNG icons 192/512), `apple-touch-icon.png` (180, iOS ignores SVG icons) and `sw.js`, which every page registers. The PNGs are rendered from `icon.svg`.

- **iPhone (iOS 16.4+):** open the site in Safari, tap Share → Add to Home Screen, then open Roastyyy from the home screen. Web Push only works in the installed app; in a Safari tab the page shows a hint instead of the button.
- **Android:** Chrome offers Install, or use the menu's Add to Home screen. Notifications also work in a plain tab.

Tap **Enable Notifications** (the browser asks for permission on that tap), and the page posts the subscription to `POST /push/subscribe`. The button then reads **Turn Off Notifications**. On each load the page re-posts its subscription.

`brew-coffee` sends three notifications, each in its own step: `push-awaiting-approval` when y1 starts, `push-brewed` at the end, and `push-denied` (with the reason) in `onFailure`. Tapping one opens or focuses the app at `/`, which restores the current run so you can approve. A cancelled run sends nothing, because someone cancelled it. `notifyOwner()` in `brain/src/push.ts` never throws: it returns `{ sent, gone, failed }` as the step output and logs failures, so a broken push can't retry or stall a run. A 404 or 410 from the push service deletes that subscription.

Pushes are built with [`@block65/webcrypto-web-push`](https://github.com/block65/webcrypto-web-push): WebCrypto only, so it runs on Workers, and it encrypts with `aes128gcm` (RFC 8291) and signs with the `vapid` scheme (RFC 8292), which Apple requires. VAPID: `VAPID_PUBLIC_KEY` (var), `VAPID_PRIVATE_KEY` (secret), `VAPID_SUBJECT` (var, `https://coffee.example.com`; Apple rejects `localhost` subjects, so dev uses it too). Subscriptions live in D1 table `push_subscriptions` (migration `0005`).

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
2. Click **Yes I Want Coffee**. y2 and y3 spin side by side: the Barista consults the Coffee Break while the webcam takes 5 frames for the Drip Detective, and the page shows them. Then the coffee pot turns on and stays on.
3. The `brew-coffee` trace in http://localhost:8288 shows `approval-y1-human`, the `barista` start and result, `sign-frame-uploads`, `approval-y3-drip-detective`, `take-photo`, `plug-on`, `brew-started`, `brewing`, plus a `record-<step>-<status>` and `publish-<step>-<status>` pair per step change, `push-awaiting-approval` after y1 starts, and `record-brewed`/`publish-brewed`/`push-brewed` at the end (`record-denied`, `publish-denied` and `push-denied` in `onFailure`). The y2 and y3 spans overlap.

**Not Today, Roastyyy** cancels the run. If nobody answers for 10 minutes, the run fails, and the page shows "Approval expired, brew denied".

If a run fails with `could not find function with ID: roastyyy-hands-alexa-set-device`, hands isn't connected. Start it, then request again.

`wrangler.jsonc` sets `dev.host` to `localhost:8787`. Without it, wrangler dev rewrites request URLs to the custom domain, and the Dev Server tries to call `http://coffee.example.com/api/inngest`.

## Alexa (hands)

`hands/alexa-set-device` turns Alexa smart-home devices on and off through [alexapy](https://gitlab.com/keatontaylor/alexapy). alexapy is an unofficial API, so Amazon can break it at any time. An unreachable device (unplugged, or offline in the Alexa app) fails right away without retries, and the brew step shows which device. Other Alexa errors retry. `brew-coffee` gives `plug-on` 3m, then fails the brew step with "Timed out waiting for invoked function to complete".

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
2. The first `snap` triggers macOS's camera prompt. Permission goes to the app that launched the process (Terminal, iTerm, …). A launchd process can't get it, so on the coffee-pot Mac `hands/install-launchd.sh` installs a login agent that opens hands in a Terminal window and restarts it if it exits.

One capture records 1280×720 at 30fps, drops the first second while auto-exposure settles, and keeps 5 frames at 4fps (about 80 KB each). It takes about 2s. Concurrency is 1 on the `"camera"` key.

How a frame gets from hands to the page:

1. `brew-coffee` signs 5 upload URLs (`sign-frame-uploads`: HMAC over `PUT <key> <expires>` with `FRAME_SECRET`, valid for 5 minutes) and invokes `take-photo`.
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

## Google Calendar (optional)

Join the Google Workspace Developer Preview, enable `calendar-json.googleapis.com` and `calendarmcp.googleapis.com`, add the `calendar.events.readonly` scope to the consent screen (yourself as a test user), and create a Web OAuth client with "Use this client for an AI-powered agent" checked and redirect URIs `http://localhost:8787/mcp/callback` and `<BRAIN_URL>/mcp/callback`. Put `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `MCP_TOKEN_KEY=$(openssl rand -base64 32)` in `.dev.vars`.

## Deploy

1. In `wrangler.jsonc`, change the custom domain (`routes`, `BRAIN_URL`, `VAPID_SUBJECT`) and set `GOOGLE_CLIENT_ID` and `VAPID_PUBLIC_KEY` in `vars`.
2. `wrangler r2 bucket create roastyyy-frames` and `wrangler d1 create toastyyy-mcp-tokens` (paste its id into `database_id`), then `wrangler d1 migrations apply toastyyy-mcp-tokens --remote`.
3. Make a prod VAPID pair with `pnpm --filter @roastyyy/brain -s vapid`.
4. `wrangler secret put` for `FRAME_SECRET`, `ANTHROPIC_API_KEY`, `GOOGLE_CLIENT_SECRET`, `MCP_TOKEN_KEY` and `VAPID_PRIVATE_KEY`.

Rotating the VAPID pair breaks every existing subscription: re-enable notifications on each device. Frames are never deleted, so add an R2 lifecycle rule.

## Known issues

- **y3 always passes (demo mode).** `brew-coffee` waves the Drip Detective through, showing its remark if one arrives.
- **Alexa is unofficial and flaky.** alexapy can break whenever Amazon changes something, and `set_light_state` sometimes returns no response, so plug-on fails and `brew` times out. Cookies are checked only at startup; if they expire, run `alexa login` again.
- **Google Calendar access is flaky.** Expect to reconnect the calendar now and then.
- **No auth.** Anyone with the URL can request coffee, approve or reject a run, subscribe to pushes, and start the calendar sign-in.
- **Labs SDK, patched.** Brain pins `inngest@4.26.3-agents.25` for `inngest/experimental/agents`, and `patches/` makes it run on Workers (mirrors [inngest-js#1877](https://github.com/inngest/inngest-js/pull/1877)). `contracts` pins the same version: two `inngest` copies break `instanceof EventType`.
- **`anthropic()` needs an explicit client on Workers**, or wrangler doesn't bundle `@anthropic-ai/sdk`.
- **Event names are duplicated in Python.** `main.py` spells out the event names by hand, so renaming one in `contracts/index.ts` won't fail anything in hands.
- **Time zone is fixed** to `America/Los_Angeles`, and the Coffee Break reasons in UTC.
- **The page doesn't reconnect** if the WebSocket drops, and a page opened mid-run misses frames published before it loaded.
- **Storage keeps the old Toastyyy names** (`toastyyy-mcp-tokens`, and the `toast_*` migrations).
