import json
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand

from surveys import assistant


def text():
    tools = [t for t in assistant.BROWSER + assistant.SERVER]
    setup = {
        "generationConfig": {"responseModalities": ["AUDIO"], "temperature": assistant.TEMPERATURE},
        "systemInstruction": {"parts": [{"text": f"{assistant.RULES}\n{assistant.ON_DEVICE}\n{assistant.about_device()}"}]},
        "tools": [{"functionDeclarations": tools}],
        "inputAudioTranscription": {}, "outputAudioTranscription": {}, "contextWindowCompression": {"slidingWindow": {}},
    }
    return ("// Made by `ops/run.sh guide` from backend/surveys/assistant.py. Do not edit by hand.\n"
            f"export const setup = {json.dumps(setup, indent=1, ensure_ascii=False)}\n")


class Command(BaseCommand):
    help = "Write the road guide's instructions for the Vercel function."

    def handle(self, **_):
        out = Path(settings.ROOT) / "api/_guide.mjs"
        out.write_text(text())
        self.stdout.write(f"Wrote {out}")
