import json
import os
from pathlib import Path

from django.conf import settings
from django.core.files.storage import default_storage
from django.core.management.base import BaseCommand

from surveys import files
from surveys.models import Survey
from surveys.views import public


class Command(BaseCommand):
    help = "Copy a finished survey into the website as the public sample."

    def add_arguments(self, parser):
        parser.add_argument("survey")

    def handle(self, survey, **_):
        s = Survey.objects.with_counts().get(pk=survey, status="done")
        out = Path(os.environ.get("DEMO_DIR") or Path(settings.ROOT) / "frontend/public/demo")  # the working copy, not a deployed release
        names = ["poster.webp", "detections.json", "video.mp4"]
        names += [f"strip/{i}.webp" for i in range(s.strip_tiles)] + [f"thumbs/{p.number}.webp" for p in s.potholes.all()]
        for old in [*out.glob("strip/*"), *out.glob("thumbs/*")]:
            old.unlink()
        for n in names:
            (out / n).parent.mkdir(parents=True, exist_ok=True)
            with default_storage.open(files.key(s.pk, n)) as f:
                (out / n).write_bytes(f.read())
        (out / "survey.json").write_text(json.dumps({**public(s), "id": "sample", "owner": None}))
        (out / "potholes.json").write_text(json.dumps([p.public() for p in s.potholes.order_by("number")]))
        self.stdout.write(f"Exported {len(names)} files")
