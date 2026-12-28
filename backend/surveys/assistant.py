"""WebSocket bridge: browser <-> Django <-> Gemini Live. The API key never leaves the server."""
import asyncio
import base64
import json
import logging

from channels.generic.websocket import AsyncWebsocketConsumer
from django.conf import settings
from google import genai
from google.genai import types

from core.breaker import Breaker
from core.tickets import user_for

from .models import Survey

log = logging.getLogger("assistant")
breaker = Breaker("gemini", failures=3, reset=30)


def _fn(name, description, props=None):
    schema = {"type": "OBJECT", "properties": props or {}, "required": list(props or {})}
    return {"name": name, "description": description, **({"parameters": schema} if props else {})}


TOOLS = [{"function_declarations": [
    _fn("jump_to_pothole", "Seek the video to a pothole and highlight it.", {"id": {"type": "INTEGER"}}),
    _fn("seek_to", "Seek the video to a time in seconds.", {"seconds": {"type": "NUMBER"}}),
    _fn("set_playback", "Play or pause the video.", {"action": {"type": "STRING", "enum": ["play", "pause"]}}),
    _fn("set_speed", "Set playback speed, 0.25 to 2.", {"rate": {"type": "NUMBER"}}),
    _fn("show_view", "Switch between the footage and the 3D road.",
        {"view": {"type": "STRING", "enum": ["footage", "road"]}}),
]}]


class AssistantConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.task = None
        self.inbox = asyncio.Queue(maxsize=200)
        user = await user_for(self.scope)
        if not user:
            await self.close(code=4401)
            return
        await self.accept()
        survey = await Survey.objects.visible_to(user).filter(
            pk=self.scope["url_route"]["kwargs"]["pk"], status="done").afirst()
        if not survey or not settings.GEMINI_API_KEY or not breaker.allow():
            await self.emit("error", message="The assistant is not available right now.")
            await self.close()
            return
        holes = [p async for p in survey.potholes.exclude(state="dismissed").order_by("number")]
        self.ids = {p.number for p in holes}
        self.task = asyncio.create_task(self.run(survey, holes))

    async def disconnect(self, code):
        if self.task:
            self.task.cancel()

    async def receive(self, text_data=None, bytes_data=None):
        try:
            message = json.loads(text_data)
            self.inbox.put_nowait(message)
        except (TypeError, ValueError, asyncio.QueueFull):
            pass  # drop: stale audio/video is worthless

    async def emit(self, kind, **data):
        await self.send(text_data=json.dumps({"type": kind, **data}))

    def instructions(self, survey, holes):
        lines = "\n".join(
            f"#{p.number}: {p.severity}, {p.state}, size {p.area * 100:.1f}% of frame, closest at {p.peak_t:.1f}s, "
            f"{'left' if p.x < 0.4 else 'right' if p.x > 0.6 else 'centre'} of lane" for p in holes[:150])
        return (
            "You help a road inspector review a pothole survey. You see frames of their dashcam video with "
            "detected potholes outlined and numbered. Be plain and brief: one or two short sentences. "
            "Use the tools whenever the user asks to see, jump, play, pause or switch views. "
            "Severity is estimated from apparent size, not measured depth; say so if "
            "asked about depth or cost, and do not invent measurements.\n"
            f"Survey: {survey.duration:.0f}s of footage, {len(holes)} potholes, "
            f"estimated road condition {survey.score}/100.\n{lines}")

    async def run(self, survey, holes):
        client = genai.Client(api_key=settings.GEMINI_API_KEY, http_options={"api_version": "v1beta"})  # v1 has no live API
        config = {
            "response_modalities": ["AUDIO"],
            "system_instruction": self.instructions(survey, holes),
            "input_audio_transcription": {},
            "output_audio_transcription": {},
            "context_window_compression": {"sliding_window": {}},
            "tools": TOOLS,
        }
        try:
            async with asyncio.timeout(15) as connecting, client.aio.live.connect(
                    model=settings.GEMINI_LIVE_MODEL, config=config) as session:
                connecting.reschedule(None)
                breaker.ok()
                await self.emit("ready", model=settings.GEMINI_LIVE_MODEL)
                pumps = [asyncio.create_task(self.upstream(session)),
                         asyncio.create_task(self.downstream(session))]
                try:
                    done, _ = await asyncio.wait(pumps, return_when=asyncio.FIRST_COMPLETED)
                    for task in done:
                        task.result()
                finally:
                    for task in pumps:
                        task.cancel()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            breaker.fail(exc)
            log.exception("assistant session failed")
            await self.emit("error", message="The assistant lost its connection. Try again.")
        await self.close()

    async def upstream(self, session):
        while True:
            m = await self.inbox.get()
            kind = m.get("type")
            if kind == "audio":
                await session.send_realtime_input(audio=types.Blob(
                    data=base64.b64decode(m["data"]), mime_type="audio/pcm;rate=16000"))
            elif kind == "audio_end":
                await session.send_realtime_input(audio_stream_end=True)
            elif kind == "frame":
                await session.send_realtime_input(video=types.Blob(
                    data=base64.b64decode(m["data"]), mime_type="image/jpeg"))
            elif kind == "text":
                await session.send_realtime_input(text=str(m["text"])[:1000])

    async def downstream(self, session):
        while True:  # receive() ends after each model turn
            async for response in session.receive():
                if response.tool_call:
                    replies = []
                    for call in response.tool_call.function_calls:
                        args = dict(call.args or {})
                        ok = call.name != "jump_to_pothole" or args.get("id") in self.ids
                        if ok:
                            await self.emit("tool", name=call.name, args=args)
                        replies.append(types.FunctionResponse(
                            id=call.id, name=call.name,
                            response={"result": "done" if ok else "no pothole with that id"}))
                    await session.send_tool_response(function_responses=replies)
                content = response.server_content
                if content:
                    if content.interrupted:
                        await self.emit("interrupted")
                    if content.input_transcription and content.input_transcription.text:
                        await self.emit("transcript", role="you", text=content.input_transcription.text)
                    if content.output_transcription and content.output_transcription.text:
                        await self.emit("transcript", role="assistant", text=content.output_transcription.text)
                    for part in (content.model_turn.parts or []) if content.model_turn else []:
                        if part.inline_data:
                            await self.emit("audio", data=base64.b64encode(part.inline_data.data).decode())
                    if content.turn_complete:
                        await self.emit("turn_complete")
                if response.go_away:
                    await self.emit("error", message="This session is about to end. Start the assistant again.")
