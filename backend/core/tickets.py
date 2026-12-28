"""Single-use, 30-second tickets that let a signed-in page open a WebSocket, even from another domain."""
import secrets
from urllib.parse import parse_qs

from channels.db import database_sync_to_async
from django.conf import settings

from . import cache
from .models import User


def issue(user, login=""):
    """`login` ties the connection to one sign-in, so signing out closes it."""
    ticket = secrets.token_urlsafe(24)
    cache.client().set(f"ticket:{ticket}", f"{user.pk}|{login}", ex=30)
    return ticket


@database_sync_to_async
def _redeem(ticket):
    kept = cache.client().getdel(f"ticket:{ticket}")
    if not kept:
        return None
    pk, login = kept.split("|")
    user = User.objects.using("default").filter(pk=pk, is_active=True).first()
    if user:
        user.login_room = f"login.{login}" if login else None
    return user


async def user_for(scope):
    headers = dict(scope["headers"])
    if headers.get(b"origin", b"").decode() not in settings.ALLOWED_ORIGINS:
        return None
    ticket = parse_qs(scope["query_string"].decode()).get("ticket", [""])[0]
    return await _redeem(ticket) if ticket else None
