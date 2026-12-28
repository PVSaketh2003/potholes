import brotli
import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext

from core.models import User
from surveys.models import Pothole, Survey

pytestmark = pytest.mark.django_db
J = "application/json"
INJECTIONS = ["' OR '1'='1", "'; DROP TABLE surveys_survey; --", "%' UNION SELECT password FROM core_user --", "\\", "\x00", "%"]


def names(r):
    return [s["name"] for s in r.json()["items"]]


def test_who_can_see_and_change_what(signed_in, survey, jobs):
    owner, other, viewer, admin = signed_in(), signed_in(name="other"), signed_in("viewer"), signed_in("admin")
    s = survey(owner.user)
    url = f"/api/surveys/{s.pk}"
    paths = (url, f"{url}/potholes", f"{url}/report.csv", f"{url}/files/poster.webp")
    for c, code in ((owner, 200), (viewer, 200), (admin, 200), (other, 404), (Client(), 401)):
        assert {c.get(p).status_code for p in paths} == {code}
    for c, code in ((other, 404), (viewer, 403), (Client(), 401), (owner, 200), (admin, 200)):
        assert c.patch(url, {"name": "Renamed"}, J).status_code == code
        assert c.patch(f"{url}/potholes/1", {"state": "repaired"}, J).status_code == code
    assert [c.delete(url).status_code for c in (other, viewer, owner)] == [404, 403, 200]
    assert not Survey.objects.exists()


@pytest.mark.parametrize("text", INJECTIONS)
def test_sql_injection_is_just_text(signed_in, survey, text):
    c = signed_in()
    survey(c.user)
    survey(signed_in(name="other").user, name="Private")
    r = c.get("/api/surveys", {"q": text})
    assert r.status_code == 200 and names(r) in ([], ["Mill Lane"]) and "Private" not in r.text
    for field in ("status", "cursor"):
        assert c.get("/api/surveys", {field: text}).status_code == 400
    s = Survey.objects.get(name="Mill Lane")
    assert c.get(f"/api/surveys/{s.pk}/potholes", {"severity": text}).status_code == 400
    c.patch(f"/api/surveys/{s.pk}", {"name": f"a{text}"}, J)
    assert Survey.objects.count() == 2 and User.objects.count() == 2


def test_pages_cover_everything_once(signed_in, survey):
    c = signed_in()
    for i in range(30):
        survey(c.user, name=f"Road {i}", holes=0)
    seen, cursor, sizes = [], "", []
    while cursor is not None:
        r = c.get("/api/surveys", {"cursor": cursor})
        seen += names(r)
        sizes.append(len(names(r)))
        cursor = r.json()["next"]
    assert sizes == [12, 12, 6] and seen == [f"Road {i}" for i in reversed(range(30))]


def test_list_costs_the_same_for_one_or_twelve(signed_in, survey, settings):
    def cost(c):
        with CaptureQueriesContext(connection, ) as q:
            assert c.get("/api/surveys").status_code == 200
        return len([x for x in q if "surveys_" in x["sql"]])
    one, many = signed_in(name="one"), signed_in(name="many")
    survey(one.user)
    for i in range(12):
        survey(many.user, name=str(i), holes=6)
    assert cost(one) == cost(many) == 1


def test_counts_leave_out_dismissed(signed_in, survey):
    c = signed_in()
    s = survey(c.user, holes=6)
    c.patch(f"/api/surveys/{s.pk}/potholes/1", {"state": "dismissed"}, J)
    assert c.get(f"/api/surveys/{s.pk}").json()["counts"] == {"total": 5, "high": 1, "medium": 2, "low": 2}


def test_list_is_cached_until_something_changes(signed_in, survey):
    c = signed_in()
    s = survey(c.user)
    c.get("/api/surveys")
    with CaptureQueriesContext(connection) as q:
        assert names(c.get("/api/surveys")) == ["Mill Lane"]
    assert not [x for x in q if "surveys_" in x["sql"]]
    c.patch(f"/api/surveys/{s.pk}", {"name": "Quarry Road"}, J)
    assert names(c.get("/api/surveys")) == ["Quarry Road"]


def test_search_and_status(signed_in, survey):
    c = signed_in()
    survey(c.user, name="Quarry Road")
    survey(c.user, name="Mill Lane", status="running")
    assert names(c.get("/api/surveys", {"q": "quarry"})) == ["Quarry Road"]
    assert names(c.get("/api/surveys", {"status": "active"})) == ["Mill Lane"]


def test_potholes_are_paged(signed_in, survey):
    c = signed_in()
    s = survey(c.user, holes=55)
    first = c.get(f"/api/surveys/{s.pk}/potholes").json()
    second = c.get(f"/api/surveys/{s.pk}/potholes", {"cursor": first["next"]}).json()
    assert len(first["items"]) == 40 and [p["number"] for p in second["items"]] == list(range(41, 56)) and not second["next"]


def test_upload_queues_a_scan(signed_in, jobs, django_capture_on_commit_callbacks):
    c = signed_in()
    with django_capture_on_commit_callbacks(execute=True):
        r = c.post("/api/surveys", {"video": SimpleUploadedFile("High Street.mp4", b"0" * 100)})
    assert r.status_code == 201 and r.json()["name"] == "High Street" and r.json()["status"] == "queued"
    assert jobs == [r.json()["id"]]


def test_uploads_are_checked(signed_in, jobs, settings):
    c = signed_in()
    assert c.post("/api/surveys", {"video": SimpleUploadedFile("a.exe", b"MZ")}).status_code == 400
    assert c.post("/api/surveys").status_code == 400
    settings.MAX_UPLOAD_MB = 0
    assert c.post("/api/surveys", {"video": SimpleUploadedFile("a.mp4", b"0")}).status_code == 413
    assert signed_in("viewer").post("/api/surveys", {"video": SimpleUploadedFile("a.mp4", b"0")}).status_code == 403
    assert not jobs and not Survey.objects.exists()


def test_uploads_are_limited(signed_in, jobs, settings):
    settings.RATE_LIMITS = {**settings.RATE_LIMITS, "upload": (1, 3600)}
    c = signed_in()
    assert [c.post("/api/surveys", {"video": SimpleUploadedFile("a.mp4", b"0")}).status_code for _ in range(2)] == [201, 429]


def test_files_are_handed_to_the_load_balancer(signed_in, survey):
    c = signed_in()
    s = survey(c.user)
    r = c.get(f"/api/surveys/{s.pk}/files/video.mp4")
    assert r["X-Accel-Redirect"] == f"/surveys/{s.pk}/video.mp4" and "private" in r["Cache-Control"]
    for bad in ("source.mp4", "../../etc/passwd", "thumbs/../video.mp4", "%2e%2e/x", "thumbs/1.webp/../../x"):
        r = c.get(f"/api/surveys/{s.pk}/files/{bad}")
        assert r.status_code == 404 and "X-Accel-Redirect" not in r


def test_json_is_brotli_compressed(signed_in, survey):
    c = signed_in()
    s = survey(c.user, holes=40)
    r = c.get(f"/api/surveys/{s.pk}/potholes", headers={"Accept-Encoding": "gzip, br"})
    assert r["Content-Encoding"] == "br" and b'"items"' in brotli.decompress(r.content)


def test_crashes_do_not_leak_details(signed_in, monkeypatch):
    from surveys import views
    monkeypatch.setattr(views, "cached", lambda *a: 1 / 0)
    r = signed_in().get("/api/surveys")
    assert r.status_code == 500 and "Zero" not in r.text and r.json()["request_id"]


def test_report(signed_in, survey):
    c = signed_in()
    s = survey(c.user)
    lines = c.get(f"/api/surveys/{s.pk}/report.csv").text.splitlines()
    assert len(lines) == 4 and lines[1].startswith("1,high,open") and Pothole.objects.count() == 3


def test_only_people_who_may_upload_get_past_the_door(client, signed_in, settings):
    assert client.get("/api/may-upload").status_code == 401
    assert signed_in(role="viewer").get("/api/may-upload").status_code == 403
    c = signed_in()
    assert c.get("/api/may-upload").status_code == 200
    settings.MIN_FREE_GB = 10 ** 9
    assert c.get("/api/may-upload").status_code == 507 and c.post("/api/surveys", {"sample": "1"}).status_code == 507
