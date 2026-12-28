import json
import uuid

from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer

from core import router
from core.tickets import user_for

from . import live
from .models import Survey


class LiveConsumer(AsyncWebsocketConsumer):
    """One socket per page. It replaces polling: the server speaks only when something changed."""

    async def connect(self):
        self.rooms, self.user = set(), await user_for(self.scope)
        if not self.user:
            return await self.close(code=4401)
        await self.accept()
        await self.enter("staff" if self.user.sees_all else f"user.{self.user.pk}")

    async def enter(self, room):
        self.rooms.add(room)
        await self.channel_layer.group_add(room, self.channel_name)

    async def disconnect(self, code):
        for room in getattr(self, "rooms", ()):
            await self.channel_layer.group_discard(room, self.channel_name)

    @database_sync_to_async
    def can_see(self, pk):
        router.use_primary.set(True)
        return Survey.objects.visible_to(self.user).filter(pk=pk).exists()

    async def receive(self, text_data=None, bytes_data=None):
        try:
            message = json.loads(text_data)
            pk = str(uuid.UUID(message["watch"]))
        except (TypeError, ValueError, KeyError):
            return
        if len(self.rooms) < 20 and await self.can_see(pk):
            await self.enter(f"survey.{pk}")
            frames = await database_sync_to_async(live.frames_so_far)(pk)
            if frames:
                await self.push({"payload": {"event": "detections", "id": pk, "start": 0, "frames": frames}})

    async def push(self, event):
        await self.send(text_data=json.dumps(event["payload"], separators=(",", ":")))
