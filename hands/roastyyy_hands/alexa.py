"""Usage:
  uv run python -m roastyyy_hands.alexa login
  uv run python -m roastyyy_hands.alexa list
  uv run python -m roastyyy_hands.alexa on  coffee     # devices.toml name or Alexa name
  uv run python -m roastyyy_hands.alexa off coffee
"""

import asyncio
import json
import os
import sys
import tomllib

from alexapy import AlexaAPI, AlexaLogin, AlexaProxy

from roastyyy_hands import HANDS_DIR

COOKIE_DIR = HANDS_DIR / ".alexa"
DEVICES = tomllib.loads((HANDS_DIR / "devices.toml").read_text())
LOGIN_HINT = "Run: uv run python -m roastyyy_hands.alexa login"
CURLY_APOSTROPHE = "’"


class NotLoggedIn(Exception):
    pass


class DeviceUnreachable(Exception):
    pass


class UnknownDevice(Exception):
    pass


def alexa_names(device: str) -> list[str]:
    if device not in DEVICES:
        raise UnknownDevice(f"{device!r} isn't in devices.toml")
    names = DEVICES[device]
    return [names] if isinstance(names, str) else names


def _new_login() -> AlexaLogin:
    email = os.environ.get("ALEXA_EMAIL")
    if not email:
        raise NotLoggedIn("Set ALEXA_EMAIL in hands/.env")
    # alexapy silently skips saving cookies if <outputpath>/.storage/ doesn't exist.
    (COOKIE_DIR / ".storage").mkdir(parents=True, exist_ok=True)
    return AlexaLogin(
        url="amazon.com",
        email=email,
        password="",
        outputpath=lambda name: str(COOKIE_DIR / name),
    )


async def _has_saved_login(login: AlexaLogin) -> bool:
    cookies = await login.load_cookie()
    return bool(cookies) and await login.test_loggedin(cookies)


_login: AlexaLogin | None = None
_login_lock = asyncio.Lock()
_entity_id_by_name: dict[str, str] = {}


async def get_login() -> AlexaLogin:
    global _login
    async with _login_lock:
        if _login is None:
            login = _new_login()
            if not await _has_saved_login(login):
                await login.close()
                raise NotLoggedIn(f"Alexa isn't logged in. {LOGIN_HINT}")
            await login.finalize_login()
            _login = login
        return _login


async def forget_login() -> None:
    global _login
    async with _login_lock:
        if _login is not None:
            await _login.close()
            _login = None


def _name_key(name: str) -> str:
    return name.replace(CURLY_APOSTROPHE, "'").casefold()


async def list_appliances() -> list[dict]:
    devices = await AlexaAPI.get_devices_gql(await get_login())
    if devices is None:
        raise RuntimeError("Failed to fetch Alexa devices (Amazon error or throttling)")
    appliances = [d["legacyAppliance"] for d in devices if d.get("legacyAppliance")]
    _entity_id_by_name.clear()
    _entity_id_by_name.update({_name_key(a["friendlyName"]): a["entityId"] for a in appliances})
    return appliances


async def entity_id(name: str) -> str:
    if _name_key(name) not in _entity_id_by_name:
        await list_appliances()
    try:
        return _entity_id_by_name[_name_key(name)]
    except KeyError:
        raise UnknownDevice(f"Alexa has no device named {name!r}") from None


async def is_powered_on(entity: str) -> bool | None:
    resp = await AlexaAPI.get_entity_state(await get_login(), entity_ids=[entity])
    for device in (resp or {}).get("deviceStates", []):
        for raw in device.get("capabilityStates", []):
            cap = json.loads(raw) if isinstance(raw, str) else raw
            if cap.get("namespace") == "Alexa.PowerController" and cap.get("name") == "powerState":
                return cap.get("value") == "ON"
    return None


async def _send_power(name: str, entity: str, on: bool) -> None:
    resp = await AlexaAPI.set_light_state(await get_login(), entity, power_on=on) or {}
    codes = [r.get("code") for r in resp.get("controlResponses", [])]
    if not codes or any(c != "SUCCESS" for c in codes) or resp.get("errors"):
        reasons = [e.get("code", "unknown error") for e in resp.get("errors", [])] or codes or ["no response"]
        if "TargetApplianceUnreachableException" in reasons:
            raise DeviceUnreachable(f"{name!r} is unreachable. Is it plugged in and online in the Alexa app?")
        raise RuntimeError(f"Alexa couldn't switch {name!r}: {', '.join(map(str, reasons))}")


async def _wait_for_power(entities: list[str], on: bool, timeout_seconds: float) -> bool:
    loop = asyncio.get_running_loop()
    deadline = loop.time() + timeout_seconds
    pending = set(entities)
    while pending and loop.time() < deadline:
        await asyncio.sleep(0.5)
        pending = {e for e in pending if await is_powered_on(e) != on}
    return not pending


async def set_power(names: list[str], on: bool, confirm_seconds: float = 5) -> bool:
    entities = [await entity_id(n) for n in names]
    for name, entity in zip(names, entities):
        await _send_power(name, entity, on)
    return await _wait_for_power(entities, on, confirm_seconds)


async def _browser_login() -> None:
    login = _new_login()
    try:
        if await _has_saved_login(login):
            print("Already logged in.")
            return
        proxy = AlexaProxy(login, "http://127.0.0.1:8765/")
        await proxy.start_proxy(host="127.0.0.1")
        print(f"Open {proxy.access_url()} in your browser and log in.")
        await asyncio.to_thread(input, "Press Enter once the page says you're logged in... ")
        await proxy.stop_proxy()
        if not await login.test_loggedin():
            raise SystemExit(f"Login not confirmed: {login.status}")
        await login.finalize_login()
        print("Logged in. Cookies saved to hands/.alexa/.")
    finally:
        await login.close()


async def _print_appliances() -> None:
    alias_by_name = {_name_key(n): k for k in DEVICES for n in alexa_names(k)}
    for a in await list_appliances():
        types = ",".join(a["applianceTypes"])
        alias = alias_by_name.get(_name_key(a["friendlyName"]), "")
        print(f"{a['friendlyName']:<30} {types:<26} {alias:<10} {a['entityId']}")


async def _cli_set_power(power: str, target: str) -> None:
    names = alexa_names(target) if target in DEVICES else [target]
    confirmed = await set_power(names, on=(power == "on"))
    note = "" if confirmed else " (sent, but Alexa didn't confirm the new state)"
    print(f"{', '.join(names)}: {power}{note}")


async def _cli(cmd: str, target: str | None) -> None:
    try:
        if cmd == "login":
            await _browser_login()
        elif cmd == "list":
            await _print_appliances()
        else:
            await _cli_set_power(cmd, target)
    except (NotLoggedIn, UnknownDevice) as e:
        raise SystemExit(str(e)) from None
    finally:
        await forget_login()


if __name__ == "__main__":
    args = sys.argv[1:]
    if not (args in (["login"], ["list"]) or (len(args) == 2 and args[0] in ("on", "off"))):
        raise SystemExit(__doc__)
    asyncio.run(_cli(args[0], args[1] if len(args) > 1 else None))
