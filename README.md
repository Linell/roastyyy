# Toastyyy

One toast run across both apps. Anyone can watch it, and only the owner can approve it:

`toast.requested` → y1 human approval → plug on (hands) → `toast.started` → sleep 3m → plug off (hands)

```
contracts/  Zod events via eventType(); gen.ts → contracts.schema.json → Pydantic
brain/      Hono on Workers: make-toast, live view (Inngest Realtime), owner routes, PWA shell in public/
hands/      uv project, Connect worker (app id toastyyy-hands): alexa-set-device
```

## Brain

| Route | Who | Does |
|---|---|---|
| `GET /` | anyone | PWA shell (`public/`), live progress for the current run |
| `GET /viewer` | anyone | `{ owner }`, which tells the page whether to show buttons |
| `GET /realtime/token` | anyone | subscribe-only Realtime token for the `toast` channel |
| `GET /login` | owner | sends signed-out visitors to voodoo, then back to `/` |
| `POST /toast` | owner | `requestToast()` sends `toast.requested` |
| `POST /toast/:id/approve` | owner | sends `approval.granted` |
| `POST /toast/:id/reject` | owner | sends `approval.rejected`, which cancels the run |

The browser never holds an Inngest key. Owner routes send events from the Worker.

`make-toast` is debounced 30s (2m timeout) and throttled to 1 per `TOAST_PERIOD` (`8h` in prod, `1m` in `.dev.vars`). It publishes each stage to the `toast` channel. `onFailure` publishes the error message, for example "Approval expired, toast denied" after 10 minutes without approval.

### Auth

All of voodoo lives in `brain/src/auth.ts`. `requireOwner` forwards the `voodoo_session` cookie to `${VOODOO_URL}/me` (5s timeout, 503 when voodoo is down, positive results cached 60s), then requires `id == OWNER_ID`. It returns 401 when signed out and 403 for anyone else. To use a different auth provider in a fork, rewrite `identify()` in that file. Nothing else imports voodoo.

`OWNER_BYPASS=1` in `.dev.vars` skips the check locally. Remove it to test the non-owner view: you'll see progress but no buttons.

## Setup

Needs Node ≥22.12, pnpm (`corepack enable` picks the pinned version), and [uv](https://docs.astral.sh/uv/).

```sh
pnpm install
(cd hands && uv sync)
cp brain/.dev.vars.example brain/.dev.vars
cp hands/.env.example hands/.env
```

Log in to Alexa once before starting hands (see below).

## Run (three terminals)

```sh
npx inngest-cli@latest dev --no-discovery -u http://localhost:8787/api/inngest
(cd brain && pnpm dev)                                # wrangler dev on :8787
(cd hands && uv run python -m toastyyy_hands.main)    # Connect worker
```

1. Open http://localhost:8787 and click **Request Toast**. The page shows "Requested", then "y1 · Human approval" once the 30s debounce ends.
2. Click **Yes I Want Toast**. The toaster (the office lights, for now) turns on, then off after 3 minutes.
3. The `make-toast` trace in http://localhost:8288 shows `approval-y1-human`, `plug-on`, `toast-started`, `toasting`, `plug-off`.

**Not Today, Toastyyy** cancels the run. If nobody answers for 10 minutes, the run fails, and the page shows "Approval expired, toast denied".

If a run fails with `could not find function with ID: toastyyy-hands-alexa-set-device`, hands isn't connected. Start it, then request again.

`wrangler.jsonc` sets `dev.host` to `localhost:8787`. Without it, wrangler dev rewrites request URLs to the custom domain, and the Dev Server tries to call `http://coffee.example.com/api/inngest`.

## Alexa (hands)

`hands/alexa-set-device` turns Alexa smart-home devices on and off through [alexapy](https://gitlab.com/keatontaylor/alexapy). alexapy is an unofficial API, so Amazon can break it at any time.

1. Put `ALEXA_EMAIL` in `hands/.env`, then log in once through your browser. Cookies are saved to `hands/.alexa/`, and the worker reuses them.
   ```sh
   cd hands
   uv run python -m toastyyy_hands.alexa login
   uv run python -m toastyyy_hands.alexa list           # your Alexa device names
   ```
2. Map brain's device names to your Alexa names in `hands/devices.toml`. Each entry is one name or a list.
3. Try it without Inngest: `uv run python -m toastyyy_hands.alexa on toaster`.
4. Try it through Inngest. Start the Dev Server and the worker (brain isn't needed), then send an event:
   ```sh
   curl -X POST localhost:8288/e/test -H 'content-type: application/json' \
     -d '{"name":"toastyyy/device.set","data":{"device":"toaster","power":"on"}}'
   ```
   You can also send it from the Dev Server UI. `make-toast` invokes the same function with `step.invoke`.

`alexa-set-device` has concurrency 1 on the `"alexa"` key (env scope), so commands run one at a time. Sending and confirming happen inside one `set-power` step because concurrency limits running steps, not runs: a separate confirm step would let another command run in between. It also gives `toaster` priority over `coffee`.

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
- **Open question: priority.** The spec's Day 10 keys priority on `event.data.approvals >= 3`. Approvals aren't tracked, so `alexa-set-device` keys on `event.data.device == 'toaster'` instead. Decide which one to keep.

### Gaps

- **Deploy config is incomplete.** `OWNER_ID` is empty in `wrangler.jsonc`, so nobody is the owner in prod until it's set. `VOODOO_URL` is a guess (`https://auth.example.com`). Not deployed.
- **Late joiners see nothing.** The page only shows messages that arrive after it subscribes. It doesn't fetch the current stage, so an owner who opens the page mid-wait gets no approve buttons until the next stage.
- **No reconnect.** The subscribe token expires after 60s. That's fine for connecting, but if the WebSocket drops, the page needs a reload.
- **Debounced requests flash.** Each `POST /toast` publishes `requested` with its own `request_id`. Only the last one runs.
- **Toasting sleep is fixed at 3m**, including in dev.
- **Not built yet:** the CI check for a stale `contracts.py`, calendar (y2), bread forensics (y3), web push and the service worker, check-coffee, announce-toast, scorers, MCP, and the toast-o-clock cron.

### Carried over

- **Location.** This scaffold lives in `toastyyy/`, not `toasther/`. The Alexa PoC (`../toasther`, which holds `alexa_mvp.py`) was not modified. Its dependencies (`alexapy`, `python-dotenv`) were merged into `hands/pyproject.toml`. Its `.venv` couldn't be moved because venvs contain absolute paths, so `uv sync` builds a new one in `hands/`.
- **Codegen input mode.** `gen.ts` uses `z.toJSONSchema(..., { io: "input" })`. Output mode adds `additionalProperties: false`, which makes Pydantic reject the `_inngest` key that invoke payloads carry.
- **Extra root model.** datamodel-codegen emits a `Contract` root model (a union of all contracts) next to the real models. It's harmless.
- **Fonts.** Whyte, Whyte Mono, and Circular aren't bundled, so the page falls back to Inter (Google Fonts).
- **Peer warning on install.** `pnpm install` warns that `@opentelemetry/sdk-trace` wants `@opentelemetry/api` <1.10.0 but finds 1.10.0. It comes from `inngest`'s own dependencies, not from this repo.
- **Toaster stand-in.** `devices.toml` maps `toaster` to the three Office bulbs until the toaster plug is connected. `coffee` is mapped to `Second plug`, which is a guess.
- **Alexa login expiry.** The worker checks the cookies only at startup. If they expire while it's running, runs fail with a login error until you run `alexa login` again.
- **Priority untested.** The `toaster` > `coffee` priority hasn't been exercised with a real backlog yet.
