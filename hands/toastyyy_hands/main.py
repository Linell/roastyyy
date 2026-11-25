import asyncio
import logging

import inngest
import pydantic
from alexapy.errors import AlexapyLoginError
from dotenv import load_dotenv
from inngest.connect import connect

from toastyyy_hands import alexa
from toastyyy_hands.contracts import AlexaSetDeviceInput, AlexaSetDeviceOutput, HelloSaid, Power

load_dotenv()

client = inngest.Inngest(app_id="toastyyy-hands")
logger = logging.getLogger("toastyyy_hands")


@client.create_function(fn_id="hello", trigger=[])
async def hello(ctx: inngest.Context) -> str:
    data = HelloSaid.model_validate(ctx.event.data)
    return f"Toastyyy, {data.name}"


@client.create_function(
    fn_id="alexa-set-device",
    trigger=inngest.TriggerEvent(event="toastyyy/device.set"),
    concurrency=[inngest.Concurrency(limit=1, key='"alexa"', scope="env")],
    priority=inngest.Priority(run="event.data.device == 'toaster' ? 600 : 0"),
)
async def alexa_set_device(ctx: inngest.Context) -> dict:
    try:
        data = AlexaSetDeviceInput.model_validate(ctx.event.data)
        names = alexa.alexa_names(data.device)
    except (pydantic.ValidationError, alexa.UnknownDevice) as e:
        raise inngest.NonRetriableError(str(e)) from e

    # Concurrency limits running steps, so a separate confirm step would let another command run in between.
    async def send_and_confirm() -> bool:
        logger.info("%s %s: %s", data.device, data.power, ", ".join(names))
        try:
            confirmed = await alexa.set_power(names, on=data.power == Power.on)
        except (alexa.NotLoggedIn, alexa.UnknownDevice) as e:
            raise inngest.NonRetriableError(str(e)) from e
        except AlexapyLoginError:
            await alexa.forget_login()
            raise
        logger.info("%s %s: done (confirmed=%s)", data.device, data.power, confirmed)
        return confirmed

    confirmed = await ctx.step.run("set-power", send_and_confirm)
    return AlexaSetDeviceOutput(
        device=data.device, alexa_names=names, power=data.power, confirmed=confirmed
    ).model_dump(mode="json")


async def require_alexa_login() -> None:
    try:
        await alexa.get_login()
    except alexa.NotLoggedIn as e:
        raise SystemExit(str(e)) from None


async def run() -> None:
    await require_alexa_login()
    try:
        await connect([(client, [hello, alexa_set_device])]).start()
    finally:
        await alexa.forget_login()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    asyncio.run(run())


if __name__ == "__main__":
    main()
