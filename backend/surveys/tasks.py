import json
import logging
import tempfile
from datetime import timedelta
from pathlib import Path

from celery import shared_task
from django.db import transaction
from django.utils import timezone

from . import files, live
from .models import Pothole, Survey

log = logging.getLogger("scan")
MAX_ATTEMPTS = 3


def update(survey, **fields):
    fields["updated"] = timezone.now()  # doubles as the heartbeat recover_stuck looks at
    changed = Survey.objects.filter(pk=survey.pk).update(**fields)
    for k, v in fields.items():
        setattr(survey, k, v)
    return changed


def fail(survey, message):
    update(survey, status="error", error=message[:300])
    live.clear(survey.pk)
    live.publish(survey, "changed", status="error")


@shared_task(bind=True, max_retries=2)
def scan(self, pk):
    from . import detector

    survey = Survey.objects.filter(pk=pk).first()
    if not survey or survey.status in ("done", "error"):
        return  # deleted, or a redelivered job that already finished
    if survey.attempts >= MAX_ATTEMPTS:
        return fail(survey, "The detector stopped three times on this video, so it was set aside.")
    live.clear(pk)
    update(survey, status="running", stage="Preparing the footage", progress=0, attempts=survey.attempts + 1)
    live.publish(survey, "changed", status="running")
    try:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            with files.local_copy(survey.source) as src:
                detector.playable(src, out / "video.mp4")
            files.save(pk, "video.mp4", out / "video.mp4")

            def on_start(**info):
                update(survey, stage="Finding potholes", **info)
                live.publish(survey, "changed", status="running")

            def on_frames(start, frames, progress, found):
                live.push_frames(survey, start, frames)
                update(survey, progress=progress)
                live.publish(survey, "progress", progress=progress, found=found, stage=survey.stage)

            result = detector.scan(out / "video.mp4", out, on_start, on_frames, lambda: Survey.objects.filter(pk=pk).exists())
            if result is None:
                return files.purge(pk)  # deleted while scanning
            files.purge(pk, "thumbs")  # a second scan may find fewer
            for f in sorted(out.rglob("*")):
                if f.is_file() and f.name != "video.mp4":
                    files.save(pk, str(f.relative_to(out)), f)
        with transaction.atomic():
            Pothole.objects.filter(survey=survey).delete()  # a retried job must not duplicate rows
            Pothole.objects.bulk_create([Pothole(survey=survey, **r) for r in result.pop("rows")], batch_size=500)
            update(survey, status="done", stage="Complete", progress=1, error="", **result)
    except detector.BadVideo as exc:
        fail(survey, str(exc))
    except Exception as exc:
        log.exception("scan failed", extra={"survey": str(pk)})
        if self.request.retries < self.max_retries:
            update(survey, status="queued", stage="Trying again")
            raise self.retry(exc=exc, countdown=5 * (self.request.retries + 1))
        fail(survey, "The scan failed. Try uploading the video again.")
    else:
        live.clear(pk)
        live.publish(survey, "changed", status="done")
        render_annotated.delay(str(pk))


@shared_task(autoretry_for=(Exception,), max_retries=2, retry_backoff=10)
def render_annotated(pk):
    """Slow and optional, so it runs after the survey is already on screen."""
    from . import detector

    survey = Survey.objects.filter(pk=pk).first()
    if not survey:
        return
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "annotated.mp4"
        with files.local_copy(files.key(pk, "video.mp4")) as video, files.local_copy(files.key(pk, "detections.json")) as d:
            detector.render(video, out, json.loads(Path(d).read_bytes()))
        files.save(pk, "annotated.mp4", out)
    if update(survey, has_annotated=True):
        live.publish(survey, "changed", status="done")
    else:
        files.purge(pk)


@shared_task
def purge_files(pk):
    files.purge(pk)


@shared_task
def recover_stuck():
    """Requeue scans whose worker vanished (no heartbeat for ten minutes)."""
    stale = Survey.objects.filter(status="running", updated__lt=timezone.now() - timedelta(minutes=10))
    for survey in stale:
        log.warning("requeueing a stuck scan", extra={"survey": str(survey.pk)})
        update(survey, status="queued", stage="Waiting for a free detector")
        scan.delay(str(survey.pk))
