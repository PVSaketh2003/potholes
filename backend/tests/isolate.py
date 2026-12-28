"""Loaded before Django reads its settings (see pytest.ini), so tests get their own Redis and folders.

This must stay a plugin: pytest-django loads the settings before conftest.py runs, and anything set there is too late.
"""
import atexit
import os
import shutil
import socket
import subprocess
import tempfile
import time

TMP = tempfile.mkdtemp(prefix="potholes-test-")
atexit.register(shutil.rmtree, TMP, ignore_errors=True)
if os.environ.get("TEST_REDIS_URL"):
    REDIS_URL = os.environ["TEST_REDIS_URL"]
else:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    server = subprocess.Popen(["redis-server", "--port", str(port), "--bind", "127.0.0.1", "--save", "", "--dir", TMP],
                              stdout=subprocess.DEVNULL)
    atexit.register(server.terminate)
    for _ in range(100):
        try:
            socket.create_connection(("127.0.0.1", port), 0.2).close()
            break
        except OSError:
            time.sleep(0.05)
    REDIS_URL = f"redis://127.0.0.1:{port}"
os.environ.update(REDIS_URL=REDIS_URL, LOCAL="1", MEDIA_ROOT=f"{TMP}/media", BACKUP_DIR=f"{TMP}/backups",
                  GEMINI_API_KEY="test-gemini-key", EMAIL_HOST_USER="road@example.com", EMAIL_HOST_PASSWORD="test-mail-password", ALLOWED_HOSTS="localhost,127.0.0.1,testserver",
                  TRACE_FILE=f"{TMP}/traces.jsonl")
os.environ.pop("DATABASE_REPLICA_URL", None)  # failover is unit tested, and rehearsed live by ops/drill.sh
