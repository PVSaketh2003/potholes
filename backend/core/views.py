import json
import time
from pathlib import Path

from django.conf import settings
from django.contrib import auth
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, connection, transaction
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404

from . import breaker, cache, codes, router, telemetry, tickets, tokens
from .http import ApiError, api, body, error, text
from .middleware import over_limit
from .models import Role, User


def healthz(request):
    return JsonResponse({"ok": True})


def readyz(request):
    """The load balancer sends traffic here only while this passes."""
    try:
        with connection.cursor() as c:
            c.execute("SELECT 1")
    except Exception:
        return error("primary database unreachable", 503)
    return JsonResponse({"ok": True, "server": settings.SERVER_NAME})


@api("GET", "POST", public=True)
def session(request):
    """GET: who is here. POST: they are still here."""
    get_token(request)  # sets the CSRF cookie
    user = request.user.public() if request.user.is_authenticated else None
    return tokens.extend(request, JsonResponse({"user": user, "assistant": bool(settings.GEMINI_API_KEY), "max_upload_mb": settings.MAX_UPLOAD_MB,
                                                "idle_seconds": settings.JWT_REFRESH_SECONDS}))


def _email(data):
    email = text(data, "email", 254).lower()
    try:
        validate_email(email)
    except ValidationError:
        raise ApiError("Enter a valid email address.", field="email")
    return email


@api("POST", public=True)
def code(request):
    """Registering and signing in start the same way: a code goes to the address."""
    data = body(request)
    return JsonResponse(codes.send(_email(data), text(data, "name", 80, required=False)))


@api("POST", public=True)
def verify(request):
    data = body(request)
    email = _email(data)
    name = codes.check(email, "".join(text(data, "code", 20).split()))
    user, status = User.objects.filter(email=email).first(), 200
    if not user:  # the code proved the address is theirs
        try:
            with transaction.atomic():
                user, status = User.objects.create_user(email, None, name=name or email.split("@")[0][:80]), 201
        except IntegrityError:
            user = User.objects.get(email=email)
    if not user.is_active:
        raise ApiError("This account is turned off. Ask an admin.", 403)
    return tokens.sign_in(request, JsonResponse({"user": user.public()}, status=status), user)


@api("POST", public=True)
def login(request):
    """Password sign-in, for accounts that have one (the first admin does)."""
    data = body(request)
    email, password = _email(data), data.get("password")
    if over_limit("auth", f"account:{email}"):
        raise ApiError("Too many attempts for this account. Wait a minute.", 429)
    user = auth.authenticate(request, email=email, password=password if isinstance(password, str) else "")
    if not user:
        raise ApiError("That email and password do not match.", 401)
    return tokens.sign_in(request, JsonResponse({"user": user.public()}), user)


@api("POST", public=True)
def logout(request):
    return tokens.sign_out(request, JsonResponse({"ok": True}))


@api("POST")
def ws_ticket(request):
    if over_limit("ticket", request.user.pk):
        raise ApiError("Too many connections were opened. Wait a minute.", 429)
    return JsonResponse({"ticket": tickets.issue(request.user, tokens.login_of(request))})


@api("GET", roles=[Role.ADMIN])
def users(request):
    try:
        after = int(request.GET.get("cursor") or 0)
    except ValueError:
        raise ApiError("Bad cursor.")
    rows = list(User.objects.filter(pk__gt=after).order_by("pk")[:26])
    return JsonResponse({"items": [{**u.public(), "joined": u.joined} for u in rows[:25]],
                         "next": str(rows[24].pk) if len(rows) > 25 else None})


@api("PATCH", roles=[Role.ADMIN])
def user_detail(request, pk):
    role = body(request).get("role")
    if role not in Role.values:
        raise ApiError("Pick a valid role.")
    user = get_object_or_404(User, pk=pk)
    if user.pk == request.user.pk:
        raise ApiError("You cannot change your own role.", 409)
    user.role = role
    user.save(update_fields=["role"])
    return JsonResponse(user.public())


def health():
    r = cache.client()
    broker = r.from_url(settings.CELERY_BROKER_URL, socket_timeout=1)
    lag = None
    if router.has_replica():
        try:
            lag = round(router.replica_lag(), 2)
        except Exception:
            pass
    backups = sorted(Path(settings.BACKUP_DIR).glob("*.dump"))
    last = r.get("backup:last")
    return {
        **telemetry.latency(30), "server": settings.SERVER_NAME, "time": time.time(),
        "queues": {q: broker.llen(q) for q in ("scan", "default")},
        "replica": {"configured": router.has_replica(), "lag": lag},
        "breakers": {n: b.state for n, b in breaker.registry.items()},
        "backup": {"count": len(backups), "last": json.loads(last) if last else None},
    }


@api("GET", roles=[Role.ADMIN])
def ops(request):
    return JsonResponse(health())
