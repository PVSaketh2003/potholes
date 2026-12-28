import redis
from django.conf import settings
from django.core.cache.backends.redis import RedisCache

from .breaker import Breaker, Open

breaker = Breaker("cache", failures=3, reset=10)
_client = None


def client():
    """Raw Redis for counters and lists, sharing database 0 with the cache."""
    global _client
    if _client is None:
        _client = redis.Redis.from_url(f"{settings.REDIS_URL}/0", socket_timeout=1, socket_connect_timeout=1,
                                       decode_responses=True)
    return _client


def attempt(fn, default=None):
    """Run a Redis operation that the app can live without."""
    try:
        return breaker.call(fn)
    except (redis.RedisError, Open):
        return default


class SafeRedisCache(RedisCache):
    """A cache outage means slower answers from the database, not errors."""

    def add(self, *a, **k):
        return attempt(lambda: super(SafeRedisCache, self).add(*a, **k), False)

    def get(self, key, default=None, version=None):
        return attempt(lambda: super(SafeRedisCache, self).get(key, default, version), default)

    def set(self, *a, **k):
        return attempt(lambda: super(SafeRedisCache, self).set(*a, **k))

    def touch(self, *a, **k):
        return attempt(lambda: super(SafeRedisCache, self).touch(*a, **k), False)

    def delete(self, *a, **k):
        return attempt(lambda: super(SafeRedisCache, self).delete(*a, **k), False)

    def has_key(self, *a, **k):
        return attempt(lambda: super(SafeRedisCache, self).has_key(*a, **k), False)
