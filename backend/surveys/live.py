"""Progress events from workers to browsers, through Redis so any server can deliver them."""
import json

from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer

from core import cache


def publish(survey, event, **data):
    """Send to whoever has this survey open, plus everyone whose list shows it."""
    message = {"type": "push", "payload": {"event": event, "id": str(survey.pk), **data}}
    groups = [f"survey.{survey.pk}"]
    if event != "detections":
        groups += [f"user.{survey.owner_id}", "staff"]
    layer = get_channel_layer()

    async def send():
        for g in groups:
            await layer.group_send(g, message)
    cache.attempt(lambda: async_to_sync(send)())


def push_frames(survey, start, frames):
    key = f"live:{survey.pk}"

    def store():
        p = cache.client().pipeline()
        p.rpush(key, *[json.dumps(f, separators=(",", ":")) for f in frames])
        p.expire(key, 3600)
        p.execute()
    cache.attempt(store)
    publish(survey, "detections", start=start, frames=frames)


def frames_so_far(pk):
    rows = cache.attempt(lambda: cache.client().lrange(f"live:{pk}", 0, -1), []) or []
    return [json.loads(r) for r in rows]


def clear(pk):
    cache.attempt(lambda: cache.client().delete(f"live:{pk}"))
