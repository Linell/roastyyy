"""toastyyy-hands: Connect worker. Never exposed to the Internet."""

import asyncio
import logging

import inngest
from dotenv import load_dotenv
from inngest.connect import connect

from toastyyy_hands.contracts import HelloSaid

load_dotenv()  # INNGEST_DEV=1 locally

client = inngest.Inngest(app_id="toastyyy-hands")


# Invoke-only: brain calls this with step.invoke, never via an event.
@client.create_function(fn_id="hello", trigger=[])
async def hello(ctx: inngest.Context) -> str:
    data = HelloSaid.model_validate(ctx.event.data)
    return f"Toastyyy, {data.name}"


def main() -> None:
    logging.basicConfig(level=logging.INFO)
    asyncio.run(connect([(client, [hello])]).start())


if __name__ == "__main__":
    main()
