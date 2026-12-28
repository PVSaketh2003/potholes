"""Sign-in with JSON Web Tokens, kept in cookies that scripts on the page cannot read.

A short access token proves who you are. When it runs out, a longer refresh token quietly gets you a new one,
but only while its Login row exists, so signing out really ends it.
"""
import time
from datetime import timedelta

import jwt
from django.conf import settings
from django.contrib.auth.models import AnonymousUser
from django.core.cache import cache
from django.middleware.csrf import rotate_token
from django.utils import timezone
from django.utils.functional import SimpleLazyObject

from .models import Login, User

PREFIX = "" if settings.LOCAL else "__Host-"  # cannot be set or overwritten by a sibling subdomain
LIFE = {"access": settings.JWT_ACCESS_SECONDS, "refresh": settings.JWT_REFRESH_SECONDS}


def make(kind, user_pk, login_pk, life=None):
    now = int(time.time())
    return jwt.encode({"typ": kind, "sub": str(user_pk), "sid": str(login_pk), "iat": now, "exp": now + (life or LIFE[kind])},
                      settings.SECRET_KEY, algorithm="HS256")


def read(request, kind):
    try:
        claims = jwt.decode(request.COOKIES.get(PREFIX + kind, ""), settings.SECRET_KEY, algorithms=["HS256"],
                            options={"require": ["exp", "sub", "sid", "typ"]})
    except jwt.InvalidTokenError:
        return None
    return claims if claims["typ"] == kind else None


def set_cookie(response, kind, token):
    response.set_cookie(PREFIX + kind, token, max_age=LIFE[kind], httponly=True, samesite="Lax", secure=not settings.LOCAL)


def user_for(request):
    claims = read(request, "access")
    if not claims:
        claims = read(request, "refresh")
        if not claims or not Login.objects.filter(pk=claims["sid"], expires__gt=timezone.now()).exists():
            return AnonymousUser()
    if cache.get(f"signed-out:{claims['sid']}"):
        return AnonymousUser()
    user = User.objects.filter(pk=claims["sub"], is_active=True).first()
    if user and claims["typ"] == "refresh":
        request.new_access = make("access", user.pk, claims["sid"])
    return user or AnonymousUser()


def sign_in(request, response, user):
    now = timezone.now()
    user.logins.filter(expires__lt=now).delete()
    login = Login.objects.create(user=user, expires=now + timedelta(seconds=LIFE["refresh"]))
    User.objects.filter(pk=user.pk).update(last_login=now)
    for kind in LIFE:
        set_cookie(response, kind, make(kind, user.pk, login.pk))
    request.new_access = None
    rotate_token(request)
    return response


def sign_out(request, response):
    for kind in LIFE:
        claims = read(request, kind)
        if claims:
            Login.objects.filter(pk=claims["sid"]).delete()
            cache.set(f"signed-out:{claims['sid']}", 1, LIFE["access"])  # ends access tokens already handed out
        response.delete_cookie(PREFIX + kind, samesite="Lax")
        if PREFIX:
            response.cookies[PREFIX + kind]["secure"] = True  # browsers ignore a __Host- cookie without it
    request.new_access = None
    return response


class JwtAuth:
    """Sets request.user from the cookies, looked up only if a view asks for it."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        request.new_access = None
        request.user = SimpleLazyObject(lambda: user_for(request))
        response = self.get_response(request)
        if request.new_access:
            set_cookie(response, "access", request.new_access)
        return response
