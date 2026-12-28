import base64
import binascii
import csv
import hashlib
import shutil
import time
import uuid
from datetime import datetime
from pathlib import Path

from django.conf import settings
from django.core.cache import cache
from django.core.files import File
from django.core.files.storage import default_storage
from django.db import transaction
from django.db.models import Q
from django.http import HttpResponse, JsonResponse
from django.shortcuts import get_object_or_404

from core.http import ApiError, api, body, text
from core.middleware import over_limit
from core.models import Role

from . import files, live, tasks
from .models import Pothole, Survey

VIDEO_TYPES = {".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm", ".mpg", ".mpeg", ".wmv", ".ts"}
WRITERS = [Role.ADMIN, Role.INSPECTOR]
PAGE = 12


# --- Cache: one version number per audience; any change bumps it and old pages simply expire ---
def _scope(user):
    return "all" if user.sees_all else f"u{user.pk}"


def _version(scope):
    return cache.get(f"v:{scope}") or 0


def touch(survey):
    for scope in ("all", f"u{survey.owner_id}"):
        cache.set(f"v:{scope}", time.time_ns(), 86400)


def cached(user, name, build):
    """Skip the cache while a survey is moving: only finished surveys are worth keeping."""
    scope = _scope(user)
    key = f"{scope}:{_version(scope)}:" + hashlib.sha256(name.encode()).hexdigest()
    value = cache.get(key)
    if value is None:
        value, keep = build()
        if keep:
            cache.set(key, value, 60)
    return value


def public(s):
    return {**{k: getattr(s, k) for k in ("name", "status", "stage", "error", "progress", "fps", "width", "height", "duration",
                                          "score", "strip_tiles", "strip_length", "has_annotated")},
            "id": str(s.pk), "created": s.created.isoformat(), "owner": {"id": s.owner_id, "name": s.owner.name},
            "counts": {k: getattr(s, k, 0) for k in ("total", "high", "medium", "low")}}


def encode_cursor(s):
    return base64.urlsafe_b64encode(f"{s.created.isoformat()}|{s.pk}".encode()).decode()


def after_cursor(qs, raw):
    try:
        created, pk = base64.urlsafe_b64decode(raw.encode()).decode().split("|")
        created, pk = datetime.fromisoformat(created), uuid.UUID(pk)
        return qs.filter(Q(created__lt=created) | Q(created=created, pk__lt=pk))
    except (ValueError, binascii.Error) as exc:
        raise ApiError("Bad cursor.") from exc


def visible(request, pk, write=False):
    s = get_object_or_404(Survey.objects.visible_to(request.user), pk=pk)
    if write and not (request.user.role == Role.ADMIN or (request.user.role == Role.INSPECTOR and s.owner_id == request.user.pk)):
        raise ApiError("Your role does not allow changes to this survey.", 403)
    return s


@api("GET", "POST")
def surveys(request):
    if request.method == "POST":
        return create(request)
    q = request.GET.get("q", "").strip().replace("\x00", "")[:80]
    status, raw = request.GET.get("status", ""), request.GET.get("cursor", "")
    if status and status not in ("done", "active", "error"):
        raise ApiError("Unknown status.")

    def build():
        qs = Survey.objects.visible_to(request.user).with_counts().order_by("-created", "-pk")
        if q:
            qs = qs.filter(name__icontains=q)
        if status:
            qs = qs.filter(status__in=["queued", "running"] if status == "active" else [status])
        if raw:
            qs = after_cursor(qs, raw)
        rows = list(qs[:PAGE + 1])
        page = rows[:PAGE]
        return ({"items": [public(s) for s in page], "next": encode_cursor(page[-1]) if len(rows) > PAGE else None},
                all(s.status in ("done", "error") for s in page))
    return JsonResponse(cached(request.user, f"list:{q}:{status}:{raw}", build))


def ready_for_upload(request):
    if request.user.role not in WRITERS:
        raise ApiError("Viewers cannot add surveys. Ask an admin for the inspector role.", 403)
    if shutil.disk_usage(settings.MEDIA_ROOT if Path(settings.MEDIA_ROOT).exists() else settings.BASE_DIR).free < settings.MIN_FREE_GB * 1024 ** 3:
        raise ApiError("There is no room for more videos right now. Delete old surveys, or tell an admin.", 507)


@api("GET")
def may_upload(request):
    """The load balancer asks this before it accepts a large file, so strangers cannot fill the disk."""
    ready_for_upload(request)
    return JsonResponse({"ok": True})


def create(request):
    ready_for_upload(request)
    wait = over_limit("upload", request.user.pk)
    if wait:
        raise ApiError(f"Upload limit reached. Try again in {wait // 60 + 1} minutes.", 429)
    upload = request.FILES.get("video")
    if upload:
        suffix = Path(upload.name).suffix.lower()
        if suffix not in VIDEO_TYPES:
            raise ApiError("Choose a video file, such as MP4, MOV or MKV.")
        if upload.size > settings.MAX_UPLOAD_MB * 1024 * 1024:
            raise ApiError(f"Videos can be up to {settings.MAX_UPLOAD_MB} MB.", 413)
        name, source = Path(upload.name).stem, upload
    elif request.POST.get("sample"):
        suffix, name = ".mp4", "Sample road"
        try:
            source = File(open(settings.SAMPLE_VIDEO, "rb"))
        except FileNotFoundError:
            raise ApiError("The sample video is not installed on this server.", 404)
    else:
        raise ApiError("Choose a video to upload.")
    survey = Survey(owner=request.user, name=text({"name": request.POST.get("name") or name}, "name", 120))
    survey.source = default_storage.save(files.key(survey.pk, f"source{suffix}"), source)
    survey.save()
    touch(survey)
    transaction.on_commit(lambda: tasks.scan.delay(str(survey.pk)))
    live.publish(survey, "changed", status="queued")
    return JsonResponse(public(survey), status=201)


@api("GET", "PATCH", "DELETE")
def survey_detail(request, pk):
    if request.method == "GET":
        def build():
            s = get_object_or_404(Survey.objects.visible_to(request.user).with_counts(), pk=pk)
            return public(s), s.status == "done" and s.has_annotated
        return JsonResponse(cached(request.user, f"survey:{pk}", build))
    s = visible(request, pk, write=True)
    if request.method == "DELETE":
        touch(s)
        live.publish(s, "deleted")
        s.delete()
        tasks.purge_files.apply_async([str(pk)], countdown=2)
        cache.delete(f"own:{pk}")
        return JsonResponse({"ok": True})
    s.name = text(body(request), "name", 120)
    s.save(update_fields=["name", "updated"])
    touch(s)
    live.publish(s, "changed", status=s.status)
    return JsonResponse(public(Survey.objects.with_counts().get(pk=pk)))


@api("GET")
def potholes(request, pk):
    severity, state = request.GET.get("severity", ""), request.GET.get("state", "")
    try:
        after = int(request.GET.get("cursor") or 0)
    except ValueError:
        raise ApiError("Bad cursor.")
    if severity not in ("", "high", "medium", "low") or state not in ("", *Pothole.State.values):
        raise ApiError("Unknown filter.")
    s = visible(request, pk)

    def build():
        qs = s.potholes.filter(number__gt=after).order_by("number")
        if severity:
            qs = qs.filter(severity=severity)
        if state:
            qs = qs.filter(state=state)
        rows = list(qs[:41])
        return {"items": [p.public() for p in rows[:40]], "next": str(rows[39].number) if len(rows) > 40 else None}, s.status == "done"
    return JsonResponse(cached(request.user, f"potholes:{pk}:{severity}:{state}:{after}", build))


@api("PATCH", roles=WRITERS)
def pothole_detail(request, pk, number):
    return JsonResponse(set_state(request, pk, number, body(request).get("state")).public())


def set_state(request, pk, number, state):
    s = visible(request, pk, write=True)
    if state not in Pothole.State.values:
        raise ApiError("Pick a valid state.")
    p = get_object_or_404(Pothole, survey=s, number=number)
    p.state = state
    p.save(update_fields=["state"])
    touch(s)
    live.publish(s, "pothole", number=number, state=state)
    return p


@api("GET")
def file(request, pk, name):
    if not files.NAMES.fullmatch(name):
        raise ApiError("Not found.", 404)
    if not request.user.sees_all:
        owner = cache.get(f"own:{pk}")
        if owner is None:
            owner = get_object_or_404(Survey, pk=pk).owner_id
            cache.set(f"own:{pk}", owner, 300)
        if owner != request.user.pk:
            raise ApiError("Not found.", 404)
    return files.serve(pk, name, f"potholes-{str(pk)[:8]}.mp4" if name == "annotated.mp4" else None)


@api("GET")
def report_csv(request, pk):
    s = visible(request, pk)
    response = HttpResponse(content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="potholes-{str(pk)[:8]}.csv"'
    out = csv.writer(response)
    out.writerow(["pothole", "severity", "state", "first_seen_s", "closest_s", "last_seen_s", "confidence", "largest_share_of_view_pct", "position_across_view_pct"])
    for p in s.potholes.order_by("number").iterator():
        out.writerow([p.number, p.severity, p.state, p.first_t, p.peak_t, p.last_t, p.confidence, round(p.area * 100, 2), round(p.x * 100)])
    return response
