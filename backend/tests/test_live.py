import json

import pytest
from asgiref.sync import sync_to_async
from channels.testing import WebsocketCommunicator

from config.asgi import application
from core import tickets
from surveys import live

pytestmark = pytest.mark.django_db(transaction=True)
ORIGIN = b"http://localhost:8080"


async def dial(user=None, origin=ORIGIN, ticket=None):
    ticket = ticket or (await sync_to_async(tickets.issue)(user) if user else "made-up")
    ws = WebsocketCommunicator(application, f"/ws/live?ticket={ticket}", headers=[(b"origin", origin)])
    ok, _ = await ws.connect()
    return ws, ok, ticket


async def test_only_valid_tickets_from_our_site_connect(person):
    user = await sync_to_async(person)()
    assert not (await dial())[1]
    assert not (await dial(user, origin=b"https://evil.example"))[1]
    ws, ok, ticket = await dial(user)
    assert ok and not (await dial(ticket=ticket))[1]  # a ticket works once
    await ws.disconnect()


async def test_updates_reach_the_owner_and_nobody_else(person, survey):
    owner, other = await sync_to_async(person)(), await sync_to_async(person)(name="other")
    s = await sync_to_async(survey)(owner, status="running")
    a, b = (await dial(owner))[0], (await dial(other))[0]
    for ws in (a, b):
        await ws.send_to(text_data=json.dumps({"watch": str(s.pk)}))
        await ws.send_to(text_data="not json")
    assert await a.receive_nothing(0.3)
    await sync_to_async(live.push_frames)(s, 0, [[1, 2], [3]])
    await sync_to_async(live.publish)(s, "changed", status="done")
    got = [json.loads(await a.receive_from(3)) for _ in range(2)]
    assert got[0]["event"] == "detections" and got[0]["frames"] == [[1, 2], [3]] and got[1]["status"] == "done"
    assert await b.receive_nothing(0.5)
    await a.disconnect()
    await b.disconnect()


async def test_joining_late_catches_up(person, survey):
    owner = await sync_to_async(person)()
    s = await sync_to_async(survey)(owner, status="running")
    await sync_to_async(live.push_frames)(s, 0, [[7]])
    ws = (await dial(owner))[0]
    await ws.send_to(text_data=json.dumps({"watch": str(s.pk)}))
    assert json.loads(await ws.receive_from(3))["frames"] == [[7]]
    await ws.disconnect()


async def test_signing_out_closes_open_connections(signed_in):
    c = await sync_to_async(signed_in)()
    ticket = (await sync_to_async(c.post)("/api/ws-ticket")).json()["ticket"]
    ws, ok, _ = await dial(ticket=ticket)
    assert ok
    await sync_to_async(c.post)("/api/logout")
    assert (await ws.receive_output(3))["type"] == "websocket.close"


async def test_a_flood_of_messages_ends_the_connection(person):
    ws = (await dial(await sync_to_async(person)()))[0]
    for _ in range(125):
        await ws.send_to(text_data="{}")
    assert (await ws.receive_output(3))["code"] == 4429
