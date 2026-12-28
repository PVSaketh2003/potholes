"""Structured logs, traces, and per-route latency percentiles shared by every server."""
import json
import logging
import os
import time
from contextvars import ContextVar

from django.conf import settings

from . import cache

request_id = ContextVar("request_id", default=None)
_STANDARD = set(vars(logging.makeLogRecord({}))) | {"message", "asctime", "taskName"}


def trace_id():
    from opentelemetry import trace
    ctx = trace.get_current_span().get_span_context()
    return format(ctx.trace_id, "032x") if ctx.is_valid else None


class JsonFormatter(logging.Formatter):
    def format(self, record):
        row = {"time": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created)) + f".{int(record.msecs):03d}Z",
               "level": record.levelname, "logger": record.name, "message": record.getMessage(),
               "server": settings.SERVER_NAME, "request_id": request_id.get(), "trace_id": trace_id()}
        row.update({k: v for k, v in vars(record).items() if k not in _STANDARD and k not in ("request", "status_code")})
        if record.exc_info:
            row["exception"] = self.formatException(record.exc_info)
        return json.dumps({k: v for k, v in row.items() if v is not None}, default=str)


def setup(kind):
    """Export to an OpenTelemetry collector when one is configured, otherwise to a local file."""
    from opentelemetry import trace
    from opentelemetry.instrumentation.celery import CeleryInstrumentor
    from opentelemetry.instrumentation.django import DjangoInstrumentor
    from opentelemetry.instrumentation.psycopg import PsycopgInstrumentor
    from opentelemetry.instrumentation.redis import RedisInstrumentor
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor, ConsoleSpanExporter

    provider = TracerProvider(resource=Resource.create({"service.name": f"potholes-{kind}",
                                                        "service.instance.id": settings.SERVER_NAME}))
    if os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT"):
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
        provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    elif os.environ.get("TRACE_FILE"):
        out = open(os.environ["TRACE_FILE"], "a", buffering=1)
        provider.add_span_processor(BatchSpanProcessor(ConsoleSpanExporter(
            out=out, formatter=lambda s: s.to_json(indent=None) + "\n")))
    trace.set_tracer_provider(provider)
    if kind == "web":
        DjangoInstrumentor().instrument(excluded_urls="healthz,readyz")
    CeleryInstrumentor().instrument()
    PsycopgInstrumentor().instrument()
    RedisInstrumentor().instrument()


BUCKETS = [5, 10, 20, 35, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 2000, 5000, 15000]


def record(route, ms):
    bucket = next((b for b in BUCKETS if ms <= b), BUCKETS[-1])
    key = f"lat:{int(time.time() // 60)}"

    def write():
        p = cache.client().pipeline(transaction=False)
        p.hincrby(key, f"{route}|{bucket}")
        p.expire(key, 7200)
        p.execute()
    cache.attempt(write)


def percentile(hist, q):
    """Estimate a percentile from bucket counts, interpolating inside the bucket."""
    total, seen, low = sum(hist.values()), 0, 0
    if not total:
        return None
    for b in BUCKETS:
        n = hist.get(b, 0)
        if n and seen + n >= q * total:
            return round(low + (b - low) * (q * total - seen) / n, 1)
        seen, low = seen + n, b
    return BUCKETS[-1]


def latency(minutes=30):
    now = int(time.time() // 60)
    p = cache.client().pipeline(transaction=False)
    for m in range(now - minutes + 1, now + 1):
        p.hgetall(f"lat:{m}")
    series, routes = [], {}
    for m, row in zip(range(now - minutes + 1, now + 1), p.execute()):
        merged = {}
        for field, n in row.items():
            route, b = field.rsplit("|", 1)
            b, n = int(b), int(n)
            merged[b] = merged.get(b, 0) + n
            hist = routes.setdefault(route, {})
            hist[b] = hist.get(b, 0) + n
        series.append({"minute": m * 60, "requests": sum(merged.values()), "p50": percentile(merged, .5),
                       "p95": percentile(merged, .95)})
    table = [{"route": r, "requests": sum(h.values()), "p50": percentile(h, .5), "p95": percentile(h, .95),
              "p99": percentile(h, .99)} for r, h in routes.items()]
    return {"series": series, "routes": sorted(table, key=lambda r: -(r["p95"] or 0))}
