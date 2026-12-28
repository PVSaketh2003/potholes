"""One-time sign-in codes sent by email. Redis holds only a keyed hash of each code, for ten minutes."""
import logging
import secrets
import smtplib

import redis
from django.conf import settings
from django.core.mail import EmailMultiAlternatives
from django.utils.crypto import constant_time_compare, salted_hmac

from . import cache
from .http import ApiError
from .middleware import over_limit

log = logging.getLogger("mail")
LIFE, WAIT, TRIES = 600, 60, 5  # seconds a code works, seconds between emails, guesses per code

TEXT = """Your Potholes sign-in code is {code}

It works once, for the next 10 minutes.
If you did not ask for it, ignore this email. Nobody can sign in without the code.
"""
HTML = """<div style="margin:0;padding:32px 16px;background:#1f2428;font-family:Helvetica,Arial,sans-serif;color:#f3f1ea">
<div style="max-width:440px;margin:0 auto;background:#2a3136;border-radius:16px;padding:32px">
<p style="margin:0 0 18px;font-size:22px;font-weight:bold;color:#f3f1ea">Potholes</p>
<p style="margin:0 0 14px;font-size:16px;color:#f3f1ea">Your sign-in code is</p>
<p style="margin:0 0 22px;padding:16px;border:3px dashed #ff3b8d;border-radius:12px;text-align:center;font-size:36px;font-weight:bold;letter-spacing:8px;color:#ffffff">{code}</p>
<p style="margin:0;font-size:14px;line-height:1.5;color:#b0b8bb">It works once, for the next 10 minutes. If you did not ask for it, ignore this email. Nobody can sign in without the code.</p>
</div></div>"""


def _hash(email, code):
    return salted_hmac("sign-in-code", f"{email}|{code}", algorithm="sha256").hexdigest()


def _keys(email):
    who = _hash(email, "")
    return f"code:{who}", f"code-tries:{who}", f"code-wait:{who}"


def _redis(fn):
    try:
        return fn(cache.client())
    except redis.RedisError as exc:
        raise ApiError("Sign-in codes are not available right now. Try again in a moment.", 503) from exc


def send(email, name):
    """The answer is the same whether or not the address has an account."""
    if not settings.EMAIL_HOST_PASSWORD:
        log.error("no mail password: set EMAIL_HOST_PASSWORD")
        raise ApiError("This server cannot send email yet, so codes are not available.", 503)
    code_key, tries_key, wait_key = _keys(email)
    if not _redis(lambda r: r.set(wait_key, 1, ex=WAIT, nx=True)):
        left = max(1, _redis(lambda r: r.ttl(wait_key)))
        raise ApiError(f"A code was sent a moment ago. You can ask for another in {left} seconds.", 429, wait=left)
    if over_limit("code", email):
        raise ApiError("Too many codes were sent to this address. Try again in an hour.", 429)
    if over_limit("mail", "all"):
        log.error("daily email limit reached")
        raise ApiError("No more codes can be sent today. Try again tomorrow.", 503)
    code = f"{secrets.randbelow(10 ** 6):06d}"

    def keep(r):
        p = r.pipeline()
        p.hset(code_key, mapping={"hash": _hash(email, code), "name": name})
        p.expire(code_key, LIFE)
        p.delete(tries_key)
        p.execute()
    _redis(keep)
    message = EmailMultiAlternatives(f"{code} is your Potholes sign-in code", TEXT.format(code=code), to=[email])
    message.attach_alternative(HTML.format(code=code), "text/html")
    try:
        message.send()
    except (smtplib.SMTPException, OSError) as exc:
        log.error("code not sent", extra={"cause": type(exc).__name__, "smtp_code": getattr(exc, "smtp_code", None)})
        _redis(lambda r: r.delete(code_key, wait_key))
        if isinstance(exc, smtplib.SMTPRecipientsRefused):
            raise ApiError("That address does not accept email. Check it for typos.", field="email") from exc
        raise ApiError("The email could not be sent. Try again in a minute.", 503) from exc
    return {"sent": True, "wait": WAIT, "minutes": LIFE // 60}


def check(email, code):
    """Returns the name given at sign-up. Raises unless the code is right, unused and in time."""
    code_key, tries_key, wait_key = _keys(email)
    wrong = ApiError("That code is wrong or has expired.", 401, field="code")

    def guess(r):
        p = r.pipeline()
        p.hgetall(code_key)
        p.incr(tries_key)
        p.expire(tries_key, LIFE)
        return p.execute()[:2]
    kept, tries = _redis(guess)
    if not kept:
        raise wrong
    if tries > TRIES:
        _redis(lambda r: r.delete(code_key))
        raise ApiError("Too many wrong codes. Ask for a new one.", 429, field="code")
    if not constant_time_compare(kept["hash"], _hash(email, code)):
        raise wrong
    if not _redis(lambda r: r.delete(code_key)):  # someone else just used it
        raise wrong
    _redis(lambda r: r.delete(tries_key, wait_key))
    return kept["name"]
