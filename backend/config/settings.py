"""All configuration comes from the environment, so every server is identical and disposable."""
import os
from pathlib import Path
from urllib.parse import unquote, urlparse

import certifi
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
ROOT = BASE_DIR.parent


def env(name, default=None):
    value = os.environ.get(name, default)
    if value is None:
        raise ImproperlyConfigured(f"Set the {name} environment variable")
    return value


def flag(name, default="0"):
    return env(name, default).lower() in ("1", "true", "yes")


LOCAL = flag("LOCAL")  # plain-http development on this machine
DEBUG = False
SECRET_KEY = env("DJANGO_SECRET_KEY")
SERVER_NAME = env("SERVER_NAME", "web")
ALLOWED_HOSTS = env("ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
ALLOWED_ORIGINS = env("ALLOWED_ORIGINS", "http://localhost:8080,http://127.0.0.1:8080").split(",")
CSRF_TRUSTED_ORIGINS = ALLOWED_ORIGINS

INSTALLED_APPS = [
    "django.contrib.auth", "django.contrib.contenttypes", "django.contrib.postgres",
    "channels", "core", "surveys",
]
MIDDLEWARE = [
    "core.middleware.Observe",
    "django.middleware.security.SecurityMiddleware",
    "core.middleware.Brotli",
    "core.middleware.ReadYourWrites",
    "core.middleware.RateLimit",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "core.tokens.JwtAuth",
]
ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"
USE_TZ = True
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
APPEND_SLASH = False


# --- Databases: writes go to the primary, reads to a streaming replica (core/router.py) ---
def database(url):
    u = urlparse(url)
    return {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": u.path.lstrip("/"), "USER": unquote(u.username or ""), "PASSWORD": unquote(u.password or ""),
        "HOST": u.hostname, "PORT": u.port or 5432,
        "OPTIONS": {
            "connect_timeout": 3,
            "options": "-c statement_timeout=8000 -c lock_timeout=4000 -c idle_in_transaction_session_timeout=30000",
            "pool": {"min_size": 1, "max_size": int(env("DB_POOL_SIZE", "12")), "timeout": 4},
        },
    }


DATABASES = {"default": database(env("DATABASE_URL"))}
if os.environ.get("DATABASE_REPLICA_URL"):
    DATABASES["replica"] = {**database(env("DATABASE_REPLICA_URL")), "TEST": {"MIRROR": "default"}}
DATABASE_ROUTERS = ["core.router.PrimaryReplicaRouter"]

# --- Redis: cache, rate limits, live updates and job queue ---
REDIS_URL = env("REDIS_URL")
CACHES = {"default": {
    "BACKEND": "core.cache.SafeRedisCache", "LOCATION": f"{REDIS_URL}/0", "KEY_PREFIX": "ph", "TIMEOUT": 300,
    "OPTIONS": {"socket_timeout": 1, "socket_connect_timeout": 1, "max_connections": 200},
}}
CHANNEL_LAYERS = {"default": {
    "BACKEND": "channels_redis.pubsub.RedisPubSubChannelLayer", "CONFIG": {"hosts": [f"{REDIS_URL}/2"]},
}}
CELERY_BROKER_URL = f"{REDIS_URL}/1"

# --- Accounts ---
AUTH_USER_MODEL = "core.User"
PASSWORD_HASHERS = ["django.contrib.auth.hashers.Argon2PasswordHasher"]  # Argon2id
JWT_ACCESS_SECONDS, JWT_REFRESH_SECONDS, JWT_SESSION_SECONDS = 60, 5 * 60, 7 * 24 * 3600  # core/tokens.py. The middle one is how long someone may be away.
CSRF_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SECURE = not LOCAL
if not LOCAL:  # __Host- cookies cannot be set or overwritten by a sibling subdomain
    CSRF_COOKIE_NAME = "__Host-csrftoken"
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_HSTS_SECONDS = 31536000
CSRF_FAILURE_VIEW = "core.http.csrf_failure"
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"

# --- Email: sign-in codes go out over SMTP. Gmail needs an app password, not the account password ---
EMAIL_HOST = env("EMAIL_HOST", "smtp.gmail.com")
EMAIL_PORT = int(env("EMAIL_PORT", "587"))
EMAIL_USE_TLS = flag("EMAIL_USE_TLS", "1")
EMAIL_HOST_USER = env("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = env("EMAIL_HOST_PASSWORD", "")
EMAIL_TIMEOUT = 10
os.environ.setdefault("SSL_CERT_FILE", certifi.where())  # Python from python.org on a Mac trusts no one by default
DEFAULT_FROM_EMAIL = f"Potholes <{EMAIL_HOST_USER}>"

# --- Files: a shared folder on one machine, or any S3-compatible bucket across many ---
MEDIA_ROOT = env("MEDIA_ROOT", str(ROOT / ".data/media"))
if os.environ.get("S3_BUCKET"):
    STORAGES = {"default": {"BACKEND": "storages.backends.s3.S3Storage", "OPTIONS": {
        "bucket_name": env("S3_BUCKET"), "endpoint_url": os.environ.get("S3_ENDPOINT_URL"),
        "querystring_expire": 3600, "file_overwrite": True, "default_acl": None,
    }}}
else:
    STORAGES = {"default": {"BACKEND": "django.core.files.storage.FileSystemStorage",
                            "OPTIONS": {"location": MEDIA_ROOT}}}
MAX_UPLOAD_MB = int(env("MAX_UPLOAD_MB", "500"))
MAX_VIDEO_SECONDS = int(env("MAX_VIDEO_SECONDS", "1800"))
DATA_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 1024 * 1024

# --- Limits: (requests, window seconds) ---
RATE_LIMITS = {
    "ip": (int(env("RATE_LIMIT_IP", "600")), 60),
    "auth": (int(env("RATE_LIMIT_AUTH", "10")), 60),
    "code": (6, 3600),  # emails to one address
    "mail": (int(env("MAIL_PER_DAY", "400")), 86400),  # Gmail stops an account at about 500 a day
    "assistant": (30, 3600),
    "caption": (90, 3600),
    "ticket": (60, 60),  # live connections opened by one person
    "upload": (int(env("RATE_LIMIT_UPLOAD", "10")), 3600),
}

MIN_FREE_GB = float(env("MIN_FREE_GB", "3"))  # uploads stop before the disk is full

# --- Jobs ---
CELERY_TASK_ACKS_LATE = True
CELERY_TASK_REJECT_ON_WORKER_LOST = True
CELERY_WORKER_PREFETCH_MULTIPLIER = 1
CELERY_TASK_IGNORE_RESULT = True
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
CELERY_BROKER_TRANSPORT_OPTIONS = {"visibility_timeout": 4 * 3600, "socket_timeout": 10, "socket_connect_timeout": 3}
CELERY_TASK_PUBLISH_RETRY_POLICY = {"max_retries": 2, "interval_start": 0.1, "interval_max": 0.5}
CELERY_TASK_DEFAULT_QUEUE = "default"
CELERY_TASK_ROUTES = {"surveys.tasks.scan": {"queue": "scan"}}
CELERY_WORKER_HIJACK_ROOT_LOGGER = False
CELERY_BEAT_SCHEDULE_FILENAME = str(ROOT / ".data/beat")
BACKUP_DIR = env("BACKUP_DIR", str(ROOT / ".data/backups"))
BACKUP_KEEP = int(env("BACKUP_KEEP", "14"))
PG_BIN = env("PG_BIN", "")

# --- Detector and assistant ---
MODEL_PATH = env("MODEL_PATH", str(ROOT / "yolo26s_potholes/weights/best.pt"))
OBJECT_MODEL_PATH = env("OBJECT_MODEL_PATH", str(ROOT / "yolo26s.pt"))  # knows vehicles and people
SAMPLE_VIDEO = env("SAMPLE_VIDEO", str(ROOT / "frontend/public/demo/video.mp4"))
GEMINI_API_KEY = env("GEMINI_API_KEY", "")  # server only: never sent to the browser
GEMINI_LIVE_MODEL = env("GEMINI_LIVE_MODEL", "gemini-4-live")
GEMINI_CAPTION_MODELS = env("GEMINI_CAPTION_MODELS", "gemini-3.5-transcribe,gemini-transcribe-1,gemini-3.1-flash-lite").split(",")

# --- One JSON object per log line, each carrying the request and trace id ---
LOGGING = {
    "version": 1, "disable_existing_loggers": False,
    "formatters": {"json": {"()": "core.telemetry.JsonFormatter"}},
    "handlers": {"out": {"class": "logging.StreamHandler", "formatter": "json"}},
    "root": {"handlers": ["out"], "level": env("LOG_LEVEL", "INFO")},
    "loggers": {"httpx": {"level": "WARNING"}, "django.request": {"level": "ERROR"}, "uvicorn.access": {"level": "WARNING"}},
}
