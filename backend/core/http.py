"""One decorator gives every endpoint the same auth, role, error and failover handling."""
import json
import logging
from functools import wraps

from django.db import DatabaseError, InterfaceError, OperationalError
from django.http import Http404, JsonResponse

from . import router
from .telemetry import request_id

log = logging.getLogger("api")


class ApiError(Exception):
    def __init__(self, message, status=400, **extra):
        super().__init__(message)
        self.message, self.status, self.extra = message, status, extra


def error(message, status, **extra):
    return JsonResponse({"error": message, "request_id": request_id.get(), **extra}, status=status)


def api(*methods, public=False, roles=None):
    def wrap(view):
        @wraps(view)
        def inner(request, *args, **kwargs):
            def attempt():
                if request.method not in methods:
                    return error("Method not allowed.", 405)
                if not public:
                    if not request.user.is_authenticated:
                        return error("Sign in to continue.", 401)
                    if roles and request.user.role not in roles:
                        return error("Your role does not allow this.", 403)
                return view(request, *args, **kwargs)
            try:
                try:
                    return attempt()
                except (OperationalError, InterfaceError) as exc:
                    if request.method != "GET" or router.use_primary.get() or not router.has_replica():
                        raise
                    router.breaker.fail(exc)  # the replica died mid-request: answer from the primary
                    router.use_primary.set(True)
                    return attempt()
            except ApiError as exc:
                return error(exc.message, exc.status, **exc.extra)
            except Http404:
                return error("Not found.", 404)
            except (DatabaseError, InterfaceError):
                log.exception("database unavailable")
                return error("The database is not answering. Try again in a moment.", 503)
            except Exception:
                log.exception("unhandled error")
                return error("Something broke on our side. Try again.", 500)
        return inner
    return wrap


def body(request):
    try:
        data = json.loads(request.body or b"{}")
    except ValueError:
        raise ApiError("Send valid JSON.")
    if not isinstance(data, dict):
        raise ApiError("Send a JSON object.")
    return data


def text(data, field, limit=200, required=True):
    value = data.get(field, "")
    if not isinstance(value, str):
        raise ApiError(f"'{field}' must be text.")
    value = value.strip().replace("\x00", "")
    if required and not value:
        raise ApiError(f"Enter a value for '{field}'.")
    if len(value) > limit:
        raise ApiError(f"'{field}' can be at most {limit} characters.")
    return value


def not_found(request, exception=None):
    return error("Not found.", 404)


def server_error(request):
    return error("Something broke on our side. Try again.", 500)


def csrf_failure(request, reason=""):
    return error("Your sign-in expired. Reload the page and try again.", 403)
