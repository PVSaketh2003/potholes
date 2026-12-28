"""Tests use a real Postgres test database and their own throwaway Redis, never the running app's data."""
import pytest
from django.conf import settings
from django.http import HttpResponse
from django.test import Client, RequestFactory

from . import isolate

PASSWORD = "wet-gravel-shoulder-41"


def enter(client, user):
    """Sign a test client in the way the site does, with the two token cookies."""
    from core import tokens
    client.cookies.update(tokens.sign_in(RequestFactory().get("/"), HttpResponse(), user).cookies)
    return client


def pytest_sessionstart(session):
    if settings.REDIS_URL != isolate.REDIS_URL or settings.MEDIA_ROOT != f"{isolate.TMP}/media":
        pytest.exit("Refusing to run: the tests are pointed at the live Redis or media folder.", returncode=3)


@pytest.fixture(autouse=True)
def clean():
    from core import breaker, cache
    for b in breaker.registry.values():
        b.ok()
    cache.client().flushall()


@pytest.fixture
def person(db):
    from core.models import User

    def make(role="inspector", name=None):
        name = name or role
        return User.objects.create_user(f"{name}@example.com", PASSWORD, name=name, role=role)
    return make


@pytest.fixture
def signed_in(person):
    def make(role="inspector", name=None):
        c = Client()
        c.user = person(role, name)
        return enter(c, c.user)
    return make


@pytest.fixture
def survey():
    from surveys.models import Pothole, Survey

    def make(owner, name="Mill Lane", status="done", holes=3, **extra):
        s = Survey.objects.create(owner=owner, name=name, status=status, source="surveys/x/source.mp4", **extra)
        Pothole.objects.bulk_create([Pothole(
            survey=s, number=i + 1, severity=("high", "medium", "low")[i % 3], first_t=i, peak_t=i, last_t=i,
            confidence=.8, area=.02, x=.5) for i in range(holes)])
        return s
    return make


@pytest.fixture
def jobs(monkeypatch):
    """Records queued scans instead of sending them to a worker."""
    from surveys import tasks
    sent = []
    monkeypatch.setattr(tasks.scan, "delay", sent.append)
    monkeypatch.setattr(tasks.render_annotated, "delay", lambda pk: None)
    monkeypatch.setattr(tasks.purge_files, "apply_async", lambda *a, **k: None)
    return sent
