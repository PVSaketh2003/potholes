#!/usr/bin/env python3
"""Load test: how many requests a second the running system serves, and how fast.

    RATE_LIMIT_IP must be raised first, or the rate limiter (correctly) stops one address:
    see README, "Load". Usage: ops/load.py [connections] [seconds]
"""
import asyncio
import collections
import sys
import time

import drill

PATHS = ["/api/surveys", "/api/session", "/api/surveys?q=road"]


async def main(connections, seconds):
    cookie, times, codes = drill.sign_in(), [], collections.Counter()
    end = time.perf_counter() + seconds

    async def user(i):
        reader, writer = await asyncio.open_connection("127.0.0.1", 8080)
        n = i
        while time.perf_counter() < end:
            start = time.perf_counter()
            writer.write(f"GET {PATHS[n % 3]} HTTP/1.1\r\nHost: localhost:8080\r\nCookie: {cookie}\r\n\r\n".encode())
            head = (await reader.readuntil(b"\r\n\r\n")).decode().lower()
            length = next(int(h.split(":")[1]) for h in head.split("\r\n") if h.startswith("content-length"))
            await reader.readexactly(length)
            times.append((time.perf_counter() - start) * 1000)
            codes[head.split()[1]] += 1
            n += 1
        writer.close()
    await asyncio.gather(*(user(i) for i in range(connections)))
    times.sort()
    print(f"{connections} connections: {len(times) / seconds:.0f} requests/s, p50 {times[len(times) // 2]:.0f} ms, "
          f"p95 {times[int(len(times) * .95)]:.0f} ms, p99 {times[int(len(times) * .99)]:.0f} ms, answers {dict(codes)}")


if __name__ == "__main__":
    asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 50, int(sys.argv[2]) if len(sys.argv) > 2 else 10))
