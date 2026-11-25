import asyncio
import logging

import httpx
import inngest
import pydantic
from alexapy.errors import AlexapyLoginError
from dotenv import load_dotenv
from inngest.connect import connect

from toastyyy_hands import alexa, camera
from toastyyy_hands.contracts import (
    AlexaSetDeviceInput,
    AlexaSetDeviceOutput,
    PhotoCaptured,
    Power,
    TakePhotoInput,
    TakePhotoOutput,
)

load_dotenv()

client = inngest.Inngest(app_id="toastyyy-hands")
logger = logging.getLogger("toastyyy_hands")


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


@client.create_function(
    fn_id="take-photo",
    trigger=inngest.TriggerEvent(event="toastyyy/photo.requested"),
    concurrency=[inngest.Concurrency(limit=1, key='"camera"', scope="env")],
)
async def take_photo(ctx: inngest.Context) -> dict:
    try:
        data = TakePhotoInput.model_validate(ctx.event.data)
    except pydantic.ValidationError as e:
        raise inngest.NonRetriableError(str(e)) from e

    async def capture_and_upload() -> list[str]:
        try:
            jpegs = await camera.capture(len(data.frames))
        except camera.CameraError as e:
            raise inngest.NonRetriableError(str(e)) from e
        async with httpx.AsyncClient(timeout=10) as http:
            for frame, jpeg in zip(data.frames, jpegs, strict=True):
                response = await http.put(
                    str(frame.upload_url), content=jpeg, headers={"content-type": "image/jpeg"}
                )
                response.raise_for_status()
        logger.info("uploaded %d frames for %s", len(jpegs), data.request_id)
        return [frame.key for frame in data.frames]

    keys = await ctx.step.run("capture-and-upload", capture_and_upload)
    await ctx.step.send_event(
        "photo-captured",
        [
            inngest.Event(
                name="toastyyy/photo.captured",
                data=PhotoCaptured(request_id=data.request_id, key=key).model_dump(mode="json"),
            )
            for key in keys
        ],
    )
    return TakePhotoOutput(keys=keys).model_dump(mode="json")


async def require_alexa_login() -> None:
    try:
        await alexa.get_login()
    except alexa.NotLoggedIn as e:
        raise SystemExit(str(e)) from None


async def run() -> None:
    await require_alexa_login()
    try:
        await connect([(client, [alexa_set_device, take_photo])]).start()
    finally:
        await alexa.forget_login()


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    asyncio.run(run())


if __name__ == "__main__":
    main()
