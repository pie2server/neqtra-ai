"""Lets the AI voice say one word every half hour, with the same key as real calls, and tells Neqtra how it went."""
import asyncio
import os

import aiohttp
from google import genai
from google.genai import types
from sqlalchemy import text

from api.db import db_client
from api.services.configuration.ai_model_configuration import get_resolved_ai_model_configuration

EVERY = 30 * 60
# A short burst of calls can use up the quota of one minute: that is over by the second try
AGAIN = 2 * 60


async def speaks(organization_id: int) -> None:
    config = (await get_resolved_ai_model_configuration(organization_id=organization_id)).effective.realtime
    # shortcut: knows Google's voice only, extend it when another provider answers the calls
    client = genai.Client(api_key=config.api_key, http_options=types.HttpOptions(api_version="v1beta"))
    async with client.aio.live.connect(model=config.model, config={"response_modalities": ["AUDIO"]}) as live:
        await live.send_realtime_input(text="Say: yes.")
        async for message in live.receive():
            if message.data:
                return
    raise RuntimeError("no sound")


async def works() -> bool:
    try:
        async with db_client.async_session() as session:
            rows = await session.execute(
                text("select distinct organization_id from telephony_phone_numbers where is_active and inbound_workflow_id is not null")
            )
            organizations = rows.scalars().all()
        for organization_id in organizations:
            await asyncio.wait_for(speaks(organization_id), 30)
        return True
    except Exception as error:
        print("failed:", type(error).__name__, str(error)[:300], flush=True)
        return False


async def main() -> None:
    url = f"{os.environ['NEQTRA_HOOK_URL']}/voice-check/{os.environ['NEQTRA_HOOK_TOKEN']}"
    while True:
        ok = await works()
        if not ok:
            await asyncio.sleep(AGAIN)
            ok = await works()
        try:
            async with aiohttp.ClientSession() as http, http.post(url, json={"ok": ok}) as answer:
                print("voice works:", ok, "- Neqtra answered", answer.status, flush=True)
        except aiohttp.ClientError as error:
            print("Neqtra can't be reached:", type(error).__name__, flush=True)
        await asyncio.sleep(EVERY)


asyncio.run(main())
