# Toastyyy

Hello-world scaffold. Brain sends `toastyyy/hello.said`, `say-hello` invokes `hands/hello`, and the run output comes from hands.

```
contracts/  Zod events via eventType(); gen.ts → contracts.schema.json → Pydantic
brain/      Hono on Workers: GET / (page), POST /hello (sends event), /api/inngest
hands/      uv project, Connect worker (app id toastyyy-hands): hello, alexa-set-device
```

## Setup

Needs Node ≥22.12, pnpm (`corepack enable` picks the pinned version), and [uv](https://docs.astral.sh/uv/).

```sh
pnpm install
(cd hands && uv sync)
cp brain/.dev.vars.example brain/.dev.vars
cp hands/.env.example hands/.env
```

## Run (three terminals)

```sh
npx inngest-cli@latest dev --no-discovery -u http://localhost:8787/api/inngest
(cd brain && pnpm dev)                                # wrangler dev on :8787
(cd hands && uv run python -m toastyyy_hands.main)    # Connect worker
```

Open http://localhost:8787 and click **Say Toastyyy**. The `say-hello` run in http://localhost:8288 should complete with output `"Toastyyy, friend"`.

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
   You can also send it from the Dev Server UI. Brain will invoke the same function with `step.invoke`.

`alexa-set-device` has concurrency 1 on the `"alexa"` key (env scope), so commands run one at a time. It also gives `toaster` priority over `coffee`.

## Regenerate contracts

```sh
pnpm gen
```

Commit `hands/toastyyy_hands/contracts.py` along with the schema change. `pnpm typecheck` runs `tsc` in `brain` and `contracts`.

## Known issues

- **Location.** This scaffold lives in `toastyyy/`, not `toasther/`. The Alexa PoC (`../toasther`, which holds `alexa_mvp.py`) was not modified. Its dependencies (`alexapy`, `python-dotenv`) were merged into `hands/pyproject.toml`. Its `.venv` couldn't be moved because venvs contain absolute paths, so `uv sync` builds a new one in `hands/`.
- **Codegen input mode.** `gen.ts` uses `z.toJSONSchema(..., { io: "input" })`. Output mode adds `additionalProperties: false`, which makes Pydantic reject the `_inngest` key that invoke payloads carry.
- **Extra root model.** datamodel-codegen emits a `Contract` root model (a union of all contracts) next to the real models. It's harmless.
- **Not built yet:** the CI check for a stale `contracts.py`, MCP, the PWA manifest and web push, signed tokens, and storage. All of these are in the spec.
- **Fonts.** Whyte, Whyte Mono, and Circular aren't bundled, so the page falls back to Inter (Google Fonts).
- **`/v1/runs/:id` REST output.** On the Dev Server, this endpoint returned `"output": ""` for `say-hello`, while the run trace showed `"Toastyyy, friend"`. This looks like a Dev Server display quirk.
- **Peer warning on install.** `pnpm install` warns that `@opentelemetry/sdk-trace` wants `@opentelemetry/api` <1.10.0 but finds 1.10.0. It comes from `inngest`'s own dependencies, not from this repo.
- **Hardcoded name.** The button always sends `name: "friend"`.
- **Toaster stand-in.** `devices.toml` maps `toaster` to the three Office bulbs until the toaster plug is connected. `coffee` is mapped to `Second plug`, which is a guess.
- **Alexa login expiry.** The worker checks the cookies only at startup. If they expire while it's running, runs fail with a login error until you run `alexa login` again.
- **Priority untested.** The `toaster` > `coffee` priority hasn't been exercised with a real backlog yet.
- **Spec divergence.** The spec's Day 10 keys priority on `event.data.approvals`. Approvals aren't tracked, so priority keys on `event.data.device == 'toaster'` instead.
