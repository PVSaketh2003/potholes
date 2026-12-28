import json
import logging
import os
import subprocess
import time
from pathlib import Path

from celery import shared_task
from django.conf import settings

from . import cache

log = logging.getLogger("backup")


def pg(tool, *args, db=None):
    d = settings.DATABASES["default"]
    cmd = [os.path.join(settings.PG_BIN, tool), "-h", d["HOST"], "-p", str(d["PORT"]), "-U", d["USER"],
           "-d", db or d["NAME"], *args]
    return subprocess.run(cmd, env={**os.environ, "PGPASSWORD": d["PASSWORD"]}, check=True, capture_output=True,
                          text=True, timeout=1800).stdout


@shared_task(autoretry_for=(subprocess.SubprocessError, OSError), max_retries=3, retry_backoff=60)
def backup_database():
    """Dump, check the dump is readable, then drop the oldest ones."""
    folder = Path(settings.BACKUP_DIR)
    folder.mkdir(parents=True, exist_ok=True)
    out = folder / time.strftime("potholes-%Y%m%d-%H%M%S.dump", time.gmtime())
    tmp = out.with_suffix(".partial")
    pg("pg_dump", "-Fc", "-f", str(tmp))
    subprocess.run([os.path.join(settings.PG_BIN, "pg_restore"), "--list", str(tmp)], check=True, capture_output=True, timeout=300)
    tmp.rename(out)
    for old in sorted(folder.glob("potholes-*.dump"))[:-settings.BACKUP_KEEP]:
        old.unlink()
    info = {"file": out.name, "bytes": out.stat().st_size, "time": time.time()}
    cache.attempt(lambda: cache.client().set("backup:last", json.dumps(info)))
    log.info("backup complete", extra=info)
    return info
