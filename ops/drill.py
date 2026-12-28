#!/usr/bin/env python3
"""Failure drill: breaks one part of the running system at a time, under light traffic, and counts what users see.

    backend/.venv/bin/python ops/drill.py          (takes about a minute; needs `ops/stack.sh up`)
"""
import collections
import http.cookiejar
import json
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = "http://localhost:8080"
env = dict(re.findall(r"^(\w+)=(.*)$", (ROOT / ".env").read_text(), re.M))


def sign_in():
    jar = http.cookiejar.CookieJar()
    o = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    o.open(f"{BASE}/api/session", timeout=5).read()
    token = next(c.value for c in jar if "csrf" in c.name)
    o.open(urllib.request.Request(f"{BASE}/api/login", json.dumps({"email": env["ADMIN_EMAIL"], "password": env["ADMIN_PASSWORD"]}).encode(),
                                  {"Content-Type": "application/json", "X-CSRFToken": token}), timeout=5).read()
    return "; ".join(f"{c.name}={c.value}" for c in jar if c.name != "fresh")


def stack(action, name):
    subprocess.run([ROOT / "backend/.venv/bin/supervisorctl", "-c", ROOT / "ops/supervisord.conf", action, name],
                   env={"ROOT": str(ROOT), "SOCK": f"/tmp/potholes-{subprocess.check_output(['id', '-u'], text=True).strip()}.sock",
                        "PATH": "/usr/bin:/bin"}, stdout=subprocess.DEVNULL, check=False)


def drill(title, part, cookie, down=6, after=4):
    results, times, stop = collections.Counter(), [], threading.Event()

    def user():
        while not stop.is_set():
            start = time.perf_counter()
            try:
                with urllib.request.urlopen(urllib.request.Request(f"{BASE}/api/surveys", headers={"Cookie": cookie}), timeout=15) as r:
                    r.read()
                    results[r.status] += 1
            except urllib.error.HTTPError as e:
                results[e.code] += 1
            except Exception as e:
                results[type(e).__name__] += 1
            times.append(time.perf_counter() - start)
            time.sleep(.55)
    users = [threading.Thread(target=user) for _ in range(4)]
    for u in users:
        u.start()
    time.sleep(1)
    try:
        if part:
            stack("stop", part)
        time.sleep(down)
    finally:
        if part:
            stack("start", part)
    time.sleep(after)
    stop.set()
    for u in users:
        u.join()
    bad = sum(n for k, n in results.items() if k != 200)
    print(f"{'✓' if not bad else '✗'} {title:38} {sum(results.values()):4} requests, {bad} failed, slowest {max(times):.2f}s  {dict(results) if bad else ''}", flush=True)
    return bad


if __name__ == "__main__":
    cookie = sign_in()
    failed = sum(drill(t, p, cookie) for t, p in (
        ("Everything healthy", None), ("One web server goes down", "web1"),
        ("The read replica goes down", "pg-replica"), ("Redis goes down", "redis")))
    sys.exit(bool(failed))
