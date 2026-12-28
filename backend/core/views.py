import json
import time
from pathlib import Path

from django.conf import settings
from django.contrib import auth
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, connection, transaction
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.shortcuts import get_object_or_404

from . import breaker, cache, router, telemetry, tickets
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


@api("GET", public=True)
def session(request):
    get_token(request)  # sets the CSRF cookie
    user = request.user.public() if request.user.is_authenticated else None
    return JsonResponse({"user": user, "assistant": bool(settings.GEMINI_API_KEY), "max_upload_mb": settings.MAX_UPLOAD_MB})


def _email(data):
    email = text(data, "email", 254).lower()
    try:
        validate_email(email)
    except ValidationError:
        raise ApiError("Enter a valid email address.", field="email")
    return email


@api("POST", public=True)
def signup(request):
    data = body(request)
    email, name, password = _email(data), text(data, "name", 80), data.get("password")
    if not isinstance(password, str) or len(password) > 200:
        raise ApiError("Enter a password.", field="password")
    try:
        validate_password(password, User(email=email, name=name))
    except ValidationError as exc:
        raise ApiError(" ".join(exc.messages), field="password")
    try:
        with transaction.atomic():
            user = User.objects.create_user(email, password, name=name)
    except IntegrityError:
        raise ApiError("That email already has an account. Sign in instead.", 409, field="email")
    auth.login(request, user)
    return JsonResponse({"user": user.public()}, status=201)


@api("POST", public=True)
def login(request):
    data = body(request)
    email, password = _email(data), data.get("password")
    if over_limit("auth", f"account:{email}"):
        raise ApiError("Too many attempts for this account. Wait a minute.", 429)
    user = auth.authenticate(request, email=email, password=password if isinstance(password, str) else "")
    if not user:
        raise ApiError("That email and password do not match.", 401)
    auth.login(request, user)
    return JsonResponse({"user": user.public()})


@api("POST", public=True)
def logout(request):
    auth.logout(request)
    return JsonResponse({"ok": True})


@api("POST")
def ws_ticket(request):
    return JsonResponse({"ticket": tickets.issue(request.user)})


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


@api("GET", roles=[Role.ADMIN])
def ops(request):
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
    return JsonResponse({
        **telemetry.latency(30), "server": settings.SERVER_NAME, "time": time.time(),
        "queues": {q: broker.llen(q) for q in ("scan", "default")},
        "replica": {"configured": router.has_replica(), "lag": lag},
        "breakers": {n: b.state for n, b in breaker.registry.items()},
        "backup": {"count": len(backups), "last": json.loads(last) if last else None},
    })
