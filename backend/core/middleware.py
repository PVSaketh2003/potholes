import logging
import time
import uuid

import brotli
from django.conf import settings

from . import cache, router, telemetry
from .http import error

log = logging.getLogger("request")


def client_ip(request):
    return request.headers.get("X-Real-IP") or request.META.get("REMOTE_ADDR", "")  # set by the load balancer


class Observe:
    """Request id, one structured log line, and a latency sample for each request."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        rid = uuid.uuid4().hex[:16]
        token, start = telemetry.request_id.set(rid), time.perf_counter()
        try:
            response = self.get_response(request)
            ms = (time.perf_counter() - start) * 1000
            match = getattr(request, "resolver_match", None)
            route = f"{request.method} /{match.route}" if match else "unmatched"
            response["X-Request-ID"], response["X-Served-By"] = rid, settings.SERVER_NAME
            if not request.path.endswith("z"):  # not the health checks
                telemetry.record(route, ms)
                log.info("request", extra={"route": route, "path": request.path, "status": response.status_code,
                                           "ms": round(ms, 1), "user": getattr(getattr(request, "user", None), "pk", None)})
            return response
        finally:
            telemetry.request_id.reset(token)


class Brotli:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        if (not response.streaming and len(response.content) > 600 and not response.has_header("Content-Encoding")
                and "br" in request.headers.get("Accept-Encoding", "")
                and response.get("Content-Type", "").startswith(("application/json", "text/"))):
            response.content = brotli.compress(response.content, quality=4)
            response["Content-Encoding"] = "br"
            response["Content-Length"] = str(len(response.content))
        response["Vary"] = ", ".join(filter(None, [response.get("Vary"), "Accept-Encoding"]))
        return response


class ReadYourWrites:
    """After you change something, your next few seconds of reads use the primary, so you always see it."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        writing = request.method not in ("GET", "HEAD", "OPTIONS")
        token = router.use_primary.set(writing or "fresh" in request.COOKIES)
        try:
            response = self.get_response(request)
        finally:
            router.use_primary.reset(token)
        if writing and response.status_code < 400:
            response.set_cookie("fresh", "1", max_age=5, httponly=True, samesite="Lax", secure=not settings.LOCAL)
        return response


def over_limit(kind, who):
    """Fixed-window counter in Redis, shared by all servers. Returns seconds to wait, or 0."""
    limit, window = settings.RATE_LIMITS[kind]
    key = f"rl:{kind}:{who}:{int(time.time() // window)}"

    def hit():
        p = cache.client().pipeline()
        p.incr(key)
        p.expire(key, window)
        return p.execute()[0]
    return window - int(time.time() % window) if (cache.attempt(hit, 0) or 0) > limit else 0


class RateLimit:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path.startswith("/api/"):
            ip = client_ip(request)
            wait = over_limit("ip", ip)
            if not wait and request.method == "POST" and request.path in ("/api/code", "/api/verify", "/api/login"):
                wait = over_limit("auth", ip)
            if wait:
                response = error(f"Too many requests. Try again in {wait} seconds.", 429)
                response["Retry-After"] = str(wait)
                return response
        return self.get_response(request)
