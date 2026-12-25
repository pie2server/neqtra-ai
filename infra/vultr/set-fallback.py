"""Tells Vobiz where to ask when Dograh doesn't answer. Safe to repeat."""
import asyncio
import os

import aiohttp
from sqlalchemy import text

from api.db import db_client


async def main() -> None:
    async with db_client.async_session() as session:
        rows = await session.execute(text("select credentials from telephony_configurations where provider = 'vobiz'"))
        accounts = rows.scalars().all()
    async with aiohttp.ClientSession() as http:
        for account in accounts:
            url = f"https://api.vobiz.ai/api/v1/Account/{account['auth_id']}/Application/{account['application_id']}/"
            headers = {"X-Auth-ID": account["auth_id"], "X-Auth-Token": account["auth_token"]}
            fallback = f"{os.environ['NEQTRA_HOOK_URL']}/no-answer/{os.environ['NEQTRA_HOOK_TOKEN']}"
            async with http.post(url, headers=headers, json={"fallback_answer_url": fallback, "fallback_method": "POST"}) as answer:
                answer.raise_for_status()
            async with http.get(url, headers=headers) as answer:
                saved = await answer.json()
            print("fallback saved:", saved.get("fallback_answer_url") == fallback, "| calls still go to Dograh:", str(saved.get("answer_url", "")).endswith("/inbound/run"))


asyncio.run(main())
