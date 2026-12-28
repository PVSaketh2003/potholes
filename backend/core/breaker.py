"""Circuit breaker: after repeated failures stop calling a broken dependency for a while, then probe it."""
import logging
import threading
import time

log = logging.getLogger("breaker")
registry = {}


class Open(Exception):
    pass


class Breaker:
    def __init__(self, name, failures=3, reset=20):
        self.name, self.limit, self.reset = name, failures, reset
        self.count, self.opened, self.lock = 0, None, threading.Lock()
        registry[name] = self

    @property
    def state(self):
        if self.opened is None:
            return "closed"
        return "half-open" if time.monotonic() - self.opened >= self.reset else "open"

    def allow(self):
        with self.lock:
            state = self.state
            if state == "half-open":
                self.opened = time.monotonic()  # let exactly one probe through per window
            return state != "open"

    def ok(self):
        if self.count or self.opened is not None:
            with self.lock:
                self.count, self.opened = 0, None

    def fail(self, exc=None):
        with self.lock:
            self.count += 1
            if self.count >= self.limit:
                if self.opened is None:
                    log.warning("circuit opened", extra={"breaker": self.name, "cause": repr(exc)})
                self.opened = time.monotonic()

    def call(self, fn, *args, **kwargs):
        if not self.allow():
            raise Open(self.name)
        try:
            result = fn(*args, **kwargs)
        except Exception as exc:
            self.fail(exc)
            raise
        self.ok()
        return result
