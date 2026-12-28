import os
import subprocess
import sys

import pytest
from django.conf import settings
from django.test import Client

from core.models import User

from .conftest import PASSWORD

pytestmark = pytest.mark.django_db
J = "application/json"


def signup(c, **extra):
    return c.post("/api/signup", {"email": "new@example.com", "name": "New", "password": PASSWORD, **extra}, J)


def test_passwords_are_argon2id(person):
    stored = person().password
    assert stored.startswith("argon2$argon2id$") and PASSWORD not in stored


def test_signup_cannot_choose_a_role(client):
    r = signup(client, role="admin")
    assert r.status_code == 201 and r.json()["user"]["role"] == "inspector"
    assert client.get("/api/session").json()["user"]["email"] == "new@example.com"


@pytest.mark.parametrize("change", [{"password": "short"}, {"password": "password123"}, {"password": 5}, {"email": "nope"},
                                    {"name": ""}, {"name": ["x"]}])
def test_bad_signups_are_explained(client, change):
    r = signup(client, **change)
    assert r.status_code == 400 and r.json()["error"] and not User.objects.exists()


def test_duplicate_email_ignores_case(client):
    signup(client)
    assert signup(Client(), email="NEW@example.com").status_code == 409


def test_login_does_not_reveal_which_part_was_wrong(client, person):
    person()
    a = client.post("/api/login", {"email": "inspector@example.com", "password": "wrong"}, J)
    b = client.post("/api/login", {"email": "nobody@example.com", "password": "wrong"}, J)
    assert a.status_code == b.status_code == 401 and a.json()["error"] == b.json()["error"]


def test_session_cookie_is_locked_down(client, person):
    person()
    r = client.post("/api/login", {"email": "inspector@example.com", "password": PASSWORD}, J)
    cookie = r.cookies["sessionid"]
    assert r.status_code == 200 and cookie["httponly"] and cookie["samesite"] == "Lax"


def test_production_cookies_need_https():
    code = ("from config import settings as s; print(s.SESSION_COOKIE_SECURE, s.CSRF_COOKIE_SECURE, "
            "s.SESSION_COOKIE_NAME, s.SECURE_HSTS_SECONDS > 0)")
    out = subprocess.run([sys.executable, "-c", code], env={**os.environ, "LOCAL": "0"}, cwd=settings.BASE_DIR,
                         capture_output=True, text=True, check=True).stdout
    assert out.split() == ["True", "True", "__Host-session", "True"]


def test_changes_need_a_csrf_token(person):
    c = Client(enforce_csrf_checks=True)
    c.force_login(person())
    assert c.post("/api/ws-ticket").status_code == 403
    c.get("/api/session")
    assert c.post("/api/ws-ticket", headers={"X-CSRFToken": c.cookies["csrftoken"].value}).status_code == 200


def test_login_attempts_are_limited(client, settings):
    settings.RATE_LIMITS = {**settings.RATE_LIMITS, "auth": (3, 60)}
    codes = [client.post("/api/login", {"email": f"a{i}@example.com", "password": "x"}, J) for i in range(5)]
    assert codes[0].status_code == 401 and codes[-1].status_code == 429 and int(codes[-1]["Retry-After"]) > 0


def test_one_account_is_limited_across_many_addresses(client, settings):
    settings.RATE_LIMITS = {**settings.RATE_LIMITS, "auth": (3, 60)}
    r = [client.post("/api/login", {"email": "a@example.com", "password": "x"}, J, headers={"X-Real-IP": f"10.0.0.{i}"})
         for i in range(5)]
    assert r[-1].status_code == 429


def test_every_address_is_limited(client, settings):
    settings.RATE_LIMITS = {**settings.RATE_LIMITS, "ip": (5, 60)}
    assert [client.get("/api/session").status_code for _ in range(7)][-1] == 429


def test_server_keys_never_reach_the_browser(signed_in):
    c = signed_in("admin")
    for path in ("/api/session", "/api/ops", "/api/users"):
        r = c.get(path)
        assert r.status_code == 200
        assert "test-gemini-key" not in r.text and settings.SECRET_KEY not in r.text and "argon2" not in r.text


@pytest.mark.parametrize("role,code", [("admin", 200), ("inspector", 403), ("viewer", 403), (None, 401)])
def test_only_admins_reach_admin_pages(signed_in, role, code):
    c = signed_in(role) if role else Client()
    assert {c.get(p).status_code for p in ("/api/ops", "/api/users")} == {code}


def test_role_changes(signed_in, person):
    admin, other = signed_in("admin"), person()
    assert admin.patch(f"/api/users/{other.pk}", {"role": "viewer"}, J).json()["role"] == "viewer"
    assert admin.patch(f"/api/users/{other.pk}", {"role": "root"}, J).status_code == 400
    assert admin.patch(f"/api/users/{admin.user.pk}", {"role": "viewer"}, J).status_code == 409
    c = Client()
    c.force_login(other)
    assert c.patch(f"/api/users/{other.pk}", {"role": "admin"}, J).status_code == 403
