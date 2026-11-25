# Toastyyy

A toaster that needs three approvals before it toasts: a silly demo of [Inngest](https://www.inngest.com) workflows, split between a Cloudflare Worker (brain) and a Python worker on the machine next to the toaster (hands). MIT licensed.

One toast run across both apps. Anyone can watch it, and only the owner can approve it:

`toast.requested` → y1 human approval → y3 bread forensics (take-photo in hands, 8 frames, batched verdict) → plug on (hands) → `toast.started` → sleep 3m → plug off (hands)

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
| `POST /toast` | owner | `requestToast()` sends `toast.requested` |
| `POST /toast/:request_id/approve` | owner | sends `approval.granted` |
| `POST /toast/:request_id/reject` | owner | sends `approval.rejected`, which cancels the run |

The browser never holds an Inngest key. Owner routes send events from the Worker.

`make-toast` is debounced 30s (2m timeout) and throttled to 1 per `TOAST_PERIOD` (`8h` in prod, `1m` in `.dev.vars`). It publishes each stage to the `toast` channel. `onFailure` publishes the error message, for example "Approval expired, toast denied" after 10 minutes without approval.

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

1. Open http://localhost:8787 and click **Request Toast**. The page shows "Requested", then "y1 · Human approval" once the 30s debounce ends.
2. Click **Yes I Want Toast**. The webcam takes 8 frames for bread forensics, and the page shows them. Then the toaster (the office lights, for now) turns on, then off after 3 minutes.
3. The `make-toast` trace in http://localhost:8288 shows `approval-y1-human`, `sign-frame-uploads`, `approval-y3-bread-forensics`, `take-photo`, `plug-on`, `toast-started`, `toasting`, `plug-off`, plus a `publish-<stage>` step per stage.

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

`bread-forensics` batches `photo.captured` (max 8, 10s timeout, keyed on `request_id`), so one run sees all 8 frames. It sends `toastyyy/bread.verdict { request_id, bread, lever_down, frames }`.

`make-toast` starts the `approval-y3-bread-forensics` wait (1m timeout) in parallel with the `take-photo` invoke, because a wait only catches events sent after it starts. No verdict, no bread, or lever up throws `NonRetriableError` with a roast, and `onFailure` shows it on the page.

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
- **Realtime.** TS SDK v4 has Realtime built in (`inngest/realtime`). It uses only `fetch` and `WebSocket`, so it runs on Workers. Verified with the Dev Server: `step.realtime.publish` from `make-toast` and `inngest.realtime.publish` from routes. The page imports `subscribe` from `esm.sh/inngest@4.27.0/realtime`, so the live view depends on esm.sh.
- **Two stages come from routes, not `make-toast`.** `POST /toast` publishes `requested` so the page responds during the 30s debounce. `POST /toast/:id/reject` publishes `cancelled`, because a cancelled run can't publish.
- **Frame uploads go through brain, not presigned R2 URLs.** Local `wrangler dev` has no S3 API, so brain signs its own `PUT /frames/...` URLs and writes through the R2 binding. Hands never holds bucket keys, and no S3 credentials exist anywhere.
- **`photo.captured` carries an R2 key, not a public URL.** A vision model can't fetch `localhost`, so `bread-forensics` will read the bytes from R2 itself. The batch stays small either way.
- **`take-photo` is triggered by `toastyyy/photo.requested`.** Python functions need a trigger. Nothing sends that event; brain invokes the function.
- **Open question: priority.** The spec's Day 10 keys priority on `event.data.approvals >= 3`. Approvals aren't tracked, so `alexa-set-device` keys on `event.data.device == 'toaster'` instead. Decide which one to keep.

### Gaps

- **Deploy config is incomplete.** `OWNER_ID` is empty in `wrangler.jsonc`, so nobody is the owner in prod until it's set. `VOODOO_URL` is a guess (`https://auth.example.com`). Not deployed.
- **Forks must change the domain.** `wrangler.jsonc` hard-codes the author's custom domain (`routes`, `BRAIN_URL`) and auth server (`VOODOO_URL`).
- **Late joiners see nothing.** The page only shows messages that arrive after it subscribes. It doesn't fetch the current stage, so an owner who opens the page mid-wait gets no approve buttons until the next stage.
- **No reconnect.** The subscribe token expires after 60s. That's fine for connecting, but if the WebSocket drops, the page needs a reload.
- **Debounced requests flash.** Each `POST /toast` publishes `requested` with its own `request_id`. Only the last one runs.
- **Toasting sleep is fixed at 3m**, including in dev.
- **Frames are never deleted.** Add an R2 lifecycle rule (say, 7 days) before deploying.
- **Deploying frames needs setup:** `wrangler r2 bucket create toastyyy-frames` and `wrangler secret put FRAME_SECRET`.
- **Bread verdict is a stub.** `inspect()` in `bread-forensics.ts` always returns bread and lever down; it doesn't look at the frames. The vision call waits for the user's own agent (not `step.ai.infer`). During development the camera sees a person at a desk, so the first real prompt will need dev stand-ins.
- **Roast path untested.** The stub never fails, so the no-bread and lever-up roasts haven't run.
- **Filmstrip not checked in a browser.** The upload, R2, realtime publish, and 8 `photo.captured` events were verified end to end against the Dev Server; the page rendering wasn't.
- **Event names are duplicated in Python.** `contracts.py` carries data models only, so `main.py` spells out `toastyyy/device.set`, `toastyyy/photo.requested`, and `toastyyy/photo.captured` by hand. A renamed event in `contracts/index.ts` won't fail anything in hands.
- **Auth cache never evicts.** `requireOwner` caches session lookups in a per-isolate `Map` and never deletes expired entries. Fine for one owner; not for real traffic.
- **Not built yet:** the CI check for a stale `contracts.py`, calendar (y2), the real bread vision check (y3), web push and the service worker, check-coffee, announce-toast, scorers, MCP, and the toast-o-clock cron.

### Carried over

- **Codegen input mode.** `gen.ts` uses `z.toJSONSchema(..., { io: "input" })`. Output mode adds `additionalProperties: false`, which makes Pydantic reject the `_inngest` key that invoke payloads carry.
- **Extra root model.** datamodel-codegen emits a `Contract` root model (a union of all contracts) next to the real models. It's harmless.
- **Fonts.** Whyte, Whyte Mono, and Circular aren't bundled, so the page falls back to Inter (Google Fonts).
- **Peer warning on install.** `pnpm install` warns that `@opentelemetry/sdk-trace` wants `@opentelemetry/api` <1.10.0 but finds 1.10.0. It comes from `inngest`'s own dependencies, not from this repo.
- **Toaster stand-in.** `devices.toml` maps `toaster` to the three Office bulbs until the toaster plug is connected. `coffee` is mapped to `Second plug`, which is a guess.
- **Alexa login expiry.** The worker checks the cookies only at startup. If they expire while it's running, runs fail with a login error until you run `alexa login` again.
- **Priority untested.** The `toaster` > `coffee` priority hasn't been exercised with a real backlog yet.
