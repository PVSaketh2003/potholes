import os
import re
import smtplib
import subprocess
import sys

import jwt
import pytest
from django.conf import settings
from django.core import mail
from django.test import Client

from core import cache, tokens
from core.models import Login, User

from .conftest import PASSWORD, enter

pytestmark = pytest.mark.django_db
J = "application/json"


def ask(c, email="new@example.com", **extra):
    return c.post("/api/code", {"email": email, **extra}, J)


def enter_code(c, code, email="new@example.com"):
    return c.post("/api/verify", {"email": email, "code": code}, J)


def mailed():
    return re.search(r"\b\d{6}\b", mail.outbox[-1].body)[0]


def other_than(code):
    return f"{(int(code) + 1) % 10 ** 6:06d}"


def forget_wait():
    r = cache.client()
    r.delete(*r.keys("code-wait:*"))


def test_passwords_are_argon2id(person):
    stored = person().password
    assert stored.startswith("argon2$argon2id$") and PASSWORD not in stored


def test_registering_with_an_emailed_code(client):
    assert ask(client, "New@Example.com", name="Asha", role="admin").status_code == 200
    assert not User.objects.exists()  # nothing is created until the address is proved
    sent = mail.outbox[0]
    assert sent.to == ["new@example.com"] and "road@example.com" in sent.from_email and mailed() in sent.subject
    r = enter_code(client, mailed())
    assert r.status_code == 201 and r.json()["user"]["role"] == "inspector" and r.json()["user"]["name"] == "Asha"
    assert client.get("/api/session").json()["user"]["email"] == "new@example.com"


def test_signing_in_with_a_code_keeps_the_account(client, person):
    user = person()
    ask(client, user.email, name="Someone else")
    r = enter_code(client, mailed(), user.email)
    assert r.status_code == 200 and r.json()["user"]["id"] == user.pk and r.json()["user"]["name"] == "inspector"
    assert User.objects.count() == 1


def test_asking_for_a_code_does_not_reveal_accounts(client, person):
    assert ask(client, person().email).json() == ask(client, "nobody@example.com").json()


def test_a_code_works_once_and_only_for_its_address(client):
    ask(client)
    code = mailed()
    assert enter_code(client, code, "other@example.com").status_code == 401
    assert enter_code(client, f" {code[:3]} {code[3:]} ").status_code == 201
    assert enter_code(Client(), code).status_code == 401


def test_guessing_a_code_stops_after_five_tries(client):
    ask(client)
    code = mailed()
    assert [enter_code(client, other_than(code)).status_code for _ in range(6)] == [401] * 5 + [429]
    assert enter_code(client, code).status_code == 401 and not User.objects.exists()


def test_a_new_code_replaces_the_old_one(client):
    ask(client)
    old = mailed()
    assert ask(client).status_code == 429 and len(mail.outbox) == 1  # one email a minute
    forget_wait()
    assert ask(client).status_code == 200
    if old != mailed():
        assert enter_code(client, old).status_code == 401
    assert enter_code(client, mailed()).status_code == 201


def test_codes_expire_and_are_stored_hashed(client):
    ask(client, name="Asha")
    r = cache.client()
    key, = r.keys("code:*")
    assert 0 < r.ttl(key) <= 600 and mailed() not in str(r.hgetall(key)) and "new@example.com" not in key
    r.delete(key)
    assert enter_code(client, mailed()).status_code == 401


def test_one_address_cannot_be_flooded(client):
    codes = []
    for i in range(8):
        codes.append(client.post("/api/code", {"email": "new@example.com"}, J, headers={"X-Real-IP": f"10.0.1.{i}"}).status_code)
        forget_wait()
    assert codes == [200] * 6 + [429] * 2 and len(mail.outbox) == 6


@pytest.mark.parametrize("data", [{"email": "nope"}, {"email": ""}, {"email": 5}, {"email": "a@example.com", "name": ["x"]},
                                  {"email": "a@example.com\nBcc: b@example.com"}, {"email": "a@example.com", "name": "x" * 81}])
def test_bad_addresses_are_explained(client, data):
    r = client.post("/api/code", data, J)
    assert r.status_code == 400 and r.json()["error"] and not mail.outbox


def test_mail_failures_are_explained_and_can_be_retried(client, monkeypatch, settings):
    def refuse(self, *a, **k):
        raise smtplib.SMTPAuthenticationError(535, b"secret detail")
    with monkeypatch.context() as m:
        m.setattr(mail.EmailMultiAlternatives, "send", refuse)
        r = ask(client)
    assert r.status_code == 503 and "secret" not in r.text
    assert ask(client).status_code == 200
    settings.EMAIL_HOST_PASSWORD = ""
    assert ask(client, "b@example.com").status_code == 503


def test_login_does_not_reveal_which_part_was_wrong(client, person):
    person()
    a = client.post("/api/login", {"email": "inspector@example.com", "password": "wrong"}, J)
    b = client.post("/api/login", {"email": "nobody@example.com", "password": "wrong"}, J)
    assert a.status_code == b.status_code == 401 and a.json()["error"] == b.json()["error"]


def test_token_cookies_are_locked_down(client, person):
    person()
    r = client.post("/api/login", {"email": "inspector@example.com", "password": PASSWORD}, J)
    assert r.status_code == 200
    for name in ("access", "refresh"):
        assert r.cookies[name]["httponly"] and r.cookies[name]["samesite"] == "Lax" and r.cookies[name].value not in r.text


def test_production_cookies_need_https():
    code = ("import django; django.setup(); from config import settings as s; from core import tokens as t; from django.http import HttpResponse as H; "
            "r = H(); t.set_cookie(r, 'access', 'x'); c = r.cookies['__Host-access']; "
            "print(bool(c['secure']), c['path'], s.CSRF_COOKIE_SECURE, s.CSRF_COOKIE_NAME, s.SECURE_HSTS_SECONDS > 0)")
    out = subprocess.run([sys.executable, "-c", code], env={**os.environ, "LOCAL": "0", "DJANGO_SETTINGS_MODULE": "config.settings"},
                         cwd=settings.BASE_DIR, capture_output=True, text=True, check=True).stdout
    assert out.split() == ["True", "/", "True", "__Host-csrftoken", "True"]


def test_the_refresh_token_renews_access(signed_in):
    c = signed_in()
    del c.cookies["access"]
    r = c.get("/api/surveys")
    assert r.status_code == 200 and r.cookies["access"].value
    del c.cookies["refresh"]
    assert c.get("/api/surveys").status_code == 200


def test_five_minutes_away_signs_you_out_and_being_there_does_not(signed_in):
    c = signed_in()
    user, login = c.user, Login.objects.get()
    assert c.cookies["refresh"]["max-age"] == 300
    c.cookies["refresh"] = tokens.make("refresh", user.pk, login.pk, 5)
    old = c.cookies["refresh"].value
    assert c.get("/api/surveys").status_code == 200 and c.cookies["refresh"].value == old  # ordinary requests do not count
    assert c.post("/api/session").json()["user"] and c.cookies["refresh"].value != old
    c.cookies["access"], c.cookies["refresh"] = tokens.make("access", user.pk, login.pk, -1), tokens.make("refresh", user.pk, login.pk, -1)
    assert c.get("/api/surveys").status_code == 401 and c.post("/api/session").json()["user"] is None


def test_tokens_are_refused_when_expired_forged_or_swapped(signed_in):
    c = signed_in()
    user, login = c.user, Login.objects.get()
    claims = {"typ": "access", "sub": str(user.pk), "sid": str(login.pk), "exp": 9999999999}
    refresh = c.cookies["refresh"].value
    bad = [tokens.make("access", user.pk, login.pk, -5), jwt.encode(claims, "x" * 40, algorithm="HS256"),
           jwt.encode(claims, None, algorithm="none"), refresh, "junk"]
    for token in bad:
        c = Client()
        c.cookies["access"] = token
        assert c.get("/api/surveys").status_code == 401
    c = Client()
    c.cookies["access"] = tokens.make("access", user.pk, login.pk)
    assert c.get("/api/surveys").status_code == 200


def test_signing_out_ends_copied_tokens(signed_in):
    c, thief = signed_in(), Client()
    thief.cookies.update(c.cookies)
    assert thief.get("/api/surveys").status_code == 200
    assert c.post("/api/logout").status_code == 200
    assert not Login.objects.exists() and c.get("/api/session").json()["user"] is None
    assert thief.get("/api/surveys").status_code == 401
    del thief.cookies["access"]
    assert thief.get("/api/surveys").status_code == 401


def test_a_disabled_account_is_out_at_once(signed_in):
    c = signed_in()
    User.objects.update(is_active=False)
    assert c.get("/api/surveys").status_code == 401


def test_changes_need_a_csrf_token(person):
    c = enter(Client(enforce_csrf_checks=True), person())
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
        assert "test-gemini-key" not in r.text and "test-mail-password" not in r.text and settings.SECRET_KEY not in r.text and "argon2" not in r.text


@pytest.mark.parametrize("role,code", [("admin", 200), ("inspector", 403), ("viewer", 403), (None, 401)])
def test_only_admins_reach_admin_pages(signed_in, role, code):
    c = signed_in(role) if role else Client()
    assert {c.get(p).status_code for p in ("/api/ops", "/api/users")} == {code}


def test_role_changes(signed_in, person):
    admin, other = signed_in("admin"), person()
    assert admin.patch(f"/api/users/{other.pk}", {"role": "viewer"}, J).json()["role"] == "viewer"
    assert admin.patch(f"/api/users/{other.pk}", {"role": "root"}, J).status_code == 400
    assert admin.patch(f"/api/users/{admin.user.pk}", {"role": "viewer"}, J).status_code == 409
    c = enter(Client(), other)
    assert c.patch(f"/api/users/{other.pk}", {"role": "admin"}, J).status_code == 403
