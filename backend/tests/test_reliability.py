import subprocess
import time
from datetime import timedelta
from pathlib import Path

import numpy as np
import pytest
import redis
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import OperationalError
from django.utils import timezone

from core import cache, router
from core.breaker import Breaker, Open
from core.tasks import backup_database
from surveys import files, tasks
from surveys.models import Survey


def test_breaker_opens_probes_and_recovers():
    b, calls = Breaker("test", failures=2, reset=0.1), []

    def broken():
        calls.append(1)
        raise OSError
    for _ in range(2):
        with pytest.raises(OSError):
            b.call(broken)
    with pytest.raises(Open):
        b.call(broken)
    assert len(calls) == 2 and b.state == "open"
    time.sleep(0.12)
    assert b.call(lambda: "ok") == "ok" and b.state == "closed"


@pytest.mark.django_db
def test_site_works_without_redis(signed_in, survey, monkeypatch, settings):
    c = signed_in()
    survey(c.user)
    monkeypatch.setattr(cache, "_client", redis.Redis(port=1, socket_connect_timeout=.2))
    monkeypatch.setattr(cache.SafeRedisCache, "get", lambda self, k, default=None, version=None: cache.attempt(cache.client().ping, default))
    monkeypatch.setattr(cache.SafeRedisCache, "set", lambda self, *a, **k: cache.attempt(cache.client().ping))
    assert c.get("/api/surveys").json()["items"][0]["name"] == "Mill Lane"


def test_reads_move_to_the_primary_when_the_replica_fails(monkeypatch):
    monkeypatch.setattr(router, "has_replica", lambda: True)
    monkeypatch.setattr(router, "_checked", 0)
    monkeypatch.setattr(router, "replica_lag", lambda: 0.0)
    r = router.PrimaryReplicaRouter()
    assert r.db_for_read(Survey) == "replica" and r.db_for_write(Survey) == "default"
    for lag in (lambda: 60.0, lambda: (_ for _ in ()).throw(OperationalError("gone"))):
        router.breaker.ok()
        monkeypatch.setattr(router, "_checked", 0)
        monkeypatch.setattr(router, "replica_lag", lag)
        assert r.db_for_read(Survey) == "default" and router.breaker.state == "open"


@pytest.mark.django_db
def test_you_always_read_your_own_writes(signed_in, survey, monkeypatch):
    c = signed_in()
    s = survey(c.user)
    r = c.patch(f"/api/surveys/{s.pk}", {"name": "New"}, "application/json")
    assert r.cookies["fresh"]["max-age"] == 5
    seen, real = [], router.PrimaryReplicaRouter.db_for_read
    monkeypatch.setattr(router.PrimaryReplicaRouter, "db_for_read", lambda *a, **k: seen.append(router.use_primary.get()) or real(*a, **k))
    c.get(f"/api/surveys/{s.pk}")
    assert seen and all(seen)


@pytest.mark.django_db
def test_a_dead_database_is_a_clear_503(signed_in, monkeypatch):
    from surveys import views

    def gone(*a):
        raise OperationalError("could not connect to 10.0.0.5")
    monkeypatch.setattr(views, "cached", gone)
    r = signed_in().get("/api/surveys")
    assert r.status_code == 503 and "10.0.0.5" not in r.text


@pytest.mark.django_db
def test_unreadable_video_gets_a_useful_message(person, survey, jobs):
    s = survey(person(), status="queued", holes=0)
    s.source = default_storage.save(files.key(s.pk, "source.mp4"), ContentFile(b"this is not a video"))
    s.save()
    tasks.scan(str(s.pk))
    s.refresh_from_db()
    assert s.status == "error" and s.error and "Traceback" not in s.error


@pytest.mark.django_db
def test_a_video_that_keeps_killing_workers_is_set_aside(person, survey):
    s = survey(person(), status="running", attempts=3)
    tasks.scan(str(s.pk))
    s.refresh_from_db()
    assert s.status == "error" and "three times" in s.error


@pytest.mark.django_db
def test_abandoned_scans_are_requeued(person, survey, jobs):
    s, fresh = survey(person(), status="running"), survey(person(name="b"), status="running")
    Survey.objects.filter(pk=s.pk).update(updated=timezone.now() - timedelta(minutes=11))
    tasks.recover_stuck()
    s.refresh_from_db()
    fresh.refresh_from_db()
    assert s.status == "queued" and fresh.status == "running" and jobs == [str(s.pk)]


@pytest.mark.django_db(transaction=True)
def test_backups_are_checked_and_rotated(settings, tmp_path, person):
    person()
    settings.BACKUP_DIR, settings.BACKUP_KEEP = str(tmp_path), 2
    for i in range(3):
        (tmp_path / f"potholes-2020010{i}-000000.dump").write_text("old")
    info = backup_database()
    kept = sorted(p.name for p in tmp_path.iterdir())
    assert len(kept) == 2 and kept[-1] == info["file"] and info["bytes"] > 1000


def test_files_work_from_a_bucket(settings, monkeypatch, tmp_path):
    from moto.server import ThreadedMotoServer
    import boto3
    for k in ("AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"):
        monkeypatch.setenv(k, "test")
    monkeypatch.setenv("AWS_DEFAULT_REGION", "us-east-1")
    server = ThreadedMotoServer(ip_address="127.0.0.1", port=0)
    server.start()
    try:
        url = "http://%s:%s" % server.get_host_and_port()
        boto3.client("s3", endpoint_url=url).create_bucket(Bucket="roads")
        settings.STORAGES = {"default": {"BACKEND": "storages.backends.s3.S3Storage", "OPTIONS": {
            "bucket_name": "roads", "endpoint_url": url, "file_overwrite": True}}}
        src = tmp_path / "v.mp4"
        src.write_bytes(b"frames")
        files.save("abc", "video.mp4", src)
        with files.local_copy("surveys/abc/video.mp4") as p:
            assert Path(p).read_bytes() == b"frames"
        r = files.serve("abc", "video.mp4")
        assert r.status_code == 302 and "Signature" in r["Location"]
        files.purge("abc")
        assert not default_storage.exists("surveys/abc/video.mp4")
    finally:
        server.stop()


def drive(speed, frames=90):
    """A camera moving over a random surface at a known speed, seen from above, then put into perspective."""
    import cv2
    from surveys.unroll import DEEP, WIDE, Unroller
    u = Unroller(640, 360)
    ground = cv2.GaussianBlur(np.random.default_rng(1).integers(0, 255, (DEEP + 3000, WIDE, 3), np.uint8), (0, 0), 3)
    ground = cv2.normalize(ground, None, 0, 255, cv2.NORM_MINMAX)
    for i in range(frames):
        end = len(ground) - int(i * speed)
        u.add(cv2.warpPerspective(ground[end - DEEP:end], np.linalg.inv(u.m), (640, 360)))
    return u


def test_the_flat_road_matches_the_distance_driven():
    u = drive(12)
    assert abs(u.travel - 89 * 12) < 30
    tiles, length = u.finish(25)
    assert length == sum(t.shape[1] for t in tiles) and abs(length - u.travel) < 640


def test_a_parked_camera_has_no_flat_road():
    assert drive(0).finish(25) == ([], 0)


@pytest.mark.model
@pytest.mark.django_db
def test_a_real_clip_end_to_end(person, survey, jobs, settings, tmp_path):
    if not (Path(settings.MODEL_PATH).exists() and Path(settings.SAMPLE_VIDEO).exists()):
        pytest.skip("weights or sample video not installed")
    clip = tmp_path / "clip.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-t", "2", "-i", settings.SAMPLE_VIDEO, "-c", "copy", str(clip)], check=True)
    s = survey(person(), status="queued", holes=2)  # leftovers of an interrupted first attempt
    s.source = default_storage.save(files.key(s.pk, "source.mp4"), ContentFile(clip.read_bytes()))
    s.save()
    tasks.scan(str(s.pk))
    s.refresh_from_db()
    assert s.status == "done", s.error
    numbers = list(s.potholes.order_by("number").values_list("number", flat=True))
    assert numbers and numbers == list(range(1, len(numbers) + 1)) and 0 <= s.score <= 100
    assert all(default_storage.exists(files.key(s.pk, n)) for n in ("video.mp4", "poster.webp", "detections.json"))
