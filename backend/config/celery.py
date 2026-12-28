import os

from celery import Celery
from celery.schedules import crontab
from celery.signals import setup_logging, worker_init

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")

app = Celery("potholes")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()
app.conf.beat_schedule = {
    "nightly-backup": {"task": "core.tasks.backup_database", "schedule": crontab(hour=2, minute=30)},
    "recover-stuck-scans": {"task": "surveys.tasks.recover_stuck", "schedule": 300},
}


@setup_logging.connect
def _logging(**_):
    import logging.config

    from django.conf import settings
    logging.config.dictConfig(settings.LOGGING)


@worker_init.connect
def _tracing(**_):
    from core import telemetry
    telemetry.setup("worker")
