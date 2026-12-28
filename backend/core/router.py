import logging
import time
from contextvars import ContextVar

from django.conf import settings
from django.db import connections

from .breaker import Breaker

log = logging.getLogger("db")
use_primary = ContextVar("use_primary", default=False)
breaker = Breaker("replica", failures=1, reset=15)
MAX_LAG, CHECK_EVERY = 5, 5
_checked = 0.0
LAG_SQL = ("SELECT CASE WHEN NOT pg_is_in_recovery() OR pg_last_wal_receive_lsn() = pg_last_wal_replay_lsn() THEN 0 "
           "ELSE COALESCE(extract(epoch FROM now() - pg_last_xact_replay_timestamp()), 0) END")


def has_replica():
    return "replica" in settings.DATABASES


def replica_lag():
    with connections["replica"].cursor() as c:
        c.execute(LAG_SQL)
        return float(c.fetchone()[0])


def replica_ok():
    """Is the replica up and fresh? Re-checked every few seconds, not on every query."""
    global _checked
    if not has_replica():
        return False
    if breaker.state == "closed" and time.monotonic() - _checked < CHECK_EVERY:
        return True
    if not breaker.allow():
        return False
    _checked = time.monotonic()
    try:
        lag = replica_lag()
        if lag > MAX_LAG:
            raise RuntimeError(f"replica is {lag:.0f}s behind")
    except Exception as exc:
        breaker.fail(exc)
        log.warning("reads moved to the primary", extra={"cause": repr(exc)})
        return False
    breaker.ok()
    return True


class PrimaryReplicaRouter:
    def db_for_read(self, model, **hints):
        return "default" if use_primary.get() or not replica_ok() else "replica"

    def db_for_write(self, model, **hints):
        return "default"

    def allow_relation(self, a, b, **hints):
        return True

    def allow_migrate(self, db, *args, **hints):
        return db == "default"
