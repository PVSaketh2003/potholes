# Potholes

Upload dashcam footage and get every pothole outlined, sized, and placed on one flat photo of the road. You can review them on the video, on that flat road, or in 3D, mark them reported or repaired, and download a CSV.

## Run it on a Mac

Needs Postgres 16, Redis, Caddy, ffmpeg, Node 22 and Python 3.13 (`brew install postgresql@16 redis caddy ffmpeg node python@3.13`), and trained weights at `yolo26s_potholes/weights/best.pt`. With `yolo26s.pt` in the project folder too, vehicles and people are no longer mistaken for potholes.

```bash
python3.13 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements-worker.txt -r backend/requirements-dev.txt
./ops/stack.sh up        # first run creates .env with fresh secrets, both databases and the admin account
```

Open http://localhost:8080.

The road guide is a Gemini Live agent on every page. It knows the app (`backend/surveys/about.md`), sees the footage, and can open, play, point at and mark things. Turn it on with `./ops/stack.sh gemini`, which asks for a Gemini API key. Its live captions sometimes mix up Indian scripts, so a mixed caption is read again from the sound (`frontend/src/script.js`, `api/caption.mjs`).

People register and sign in with a 6-digit code sent to their email. To turn that on, make an [app password](https://myaccount.google.com/apppasswords) for the Gmail account that should send the codes (it needs 2-step verification), then run `./ops/stack.sh mail`. Other mail servers work through `EMAIL_HOST` and `EMAIL_PORT`. Gmail allows about 500 emails a day.

The first admin signs in with "Use a password": `ADMIN_EMAIL` and `ADMIN_PASSWORD` in `.env`.
`./ops/stack.sh status`, `logs web1`, `restart scanner` and `down` do what they say. For live frontend editing, run `npm run dev` in `frontend/` (port 5180).

## How it fits together

```
browser ── Caddy (load balancer, site files, video) ──┬── web1 ─┐
                                                      └── web2 ─┤── Postgres primary ──> read replica
                                                                ├── Redis: cache, limits, live updates, queue
                                    scanner (YOLO) + worker <───┘
```

| Need | Where |
|---|---|
| Live updates instead of polling | `backend/surveys/consumers.py`, `frontend/src/live.js` |
| Primary and replica, with failover for reads | `backend/core/router.py` |
| Caching, and running without Redis | `backend/core/cache.py` |
| Emailed sign-in codes: hashed, 10 minutes, 5 tries, one use | `backend/core/codes.py` |
| JWT sign-in in HttpOnly cookies: 15-minute access, 7-day refresh that signing out revokes | `backend/core/tokens.py` |
| The road guide and its tools | `backend/surveys/assistant.py`, `frontend/src/parts/Guide.jsx` |
| Roles: admin, inspector (own surveys), viewer (read only) | `backend/surveys/views.py`, `backend/core/http.py` |
| Rate limits, request ids, brotli | `backend/core/middleware.py` |
| Circuit breakers | `backend/core/breaker.py` |
| Logs, traces, p95 | `backend/core/telemetry.py`, the System page |
| Backups every night, checked | `backend/core/tasks.py`, `ops/restore.sh` |
| Rolling deploy that undoes itself | `ops/deploy.sh` |

Servers keep no state, so capacity is a matter of adding web servers and scanners. With more than one machine, set `S3_BUCKET` so files are shared.

## Checks

```bash
./ops/run.sh test                          # backend, on a test database and its own Redis
cd frontend && npm run test:e2e            # the built site, desktop and phone
backend/.venv/bin/python ops/drill.py      # stops a web server, the replica and Redis under traffic
./ops/restore.sh                           # restores the newest backup into a scratch database
```

### Load

`ops/load.py 100 10` on one 10-core Mac, with model training running at the same time: about 400 to 460 requests a second, no errors, p95 70 ms at 20 connections and 1.1 s at 300. Raise `RATE_LIMIT_IP` in `.env` for the test and put it back afterwards. This has not been tested at a million users: that takes many servers, and a load test on them.

## Deploying

**Website on Vercel.** `vercel.json` builds `frontend/` and the functions in `api/`. Videos are scanned inside the visitor's own browser (`frontend/src/device/`): the footage is decoded with WebCodecs, the detector runs on the graphics card through WebGPU (or on the processor, looking at fewer frames). Safari and every iPhone browser always use the processor, because of [a WebKit bug](https://github.com/microsoft/onnxruntime/issues/26827) that makes the WebGPU build leak memory until iOS closes the page. The scan saves its progress every few seconds and carries on after a reload; four cut-offs without progress end it with a message. Browsers without WebCodecs get their frames from a `<video>` element. Also, surveys are kept in that browser's storage, separately for each account. No video is uploaded. The first scan downloads the detector, about 45 MB. The rules in `device/road.js` and `device/unroll.js` mirror `backend/surveys/`; change them together.

**Accounts on Vercel.** Everyone signs in first, with a code sent by email. There is no database: the functions keep who you are in a signed, HttpOnly cookie that lasts five minutes and is renewed while you use the app. Run `./ops/stack.sh online` once to turn on the emails and the road guide there. It uses the Gmail app password and Gemini key saved on your machine, and signed-in visitors then use that key's quota. Until then the sign-in page offers a guest visit. After changing the guide's instructions or tools, run `./ops/run.sh guide`.

**Limits and bots.** Each function checks where a request comes from, limits requests per visitor, per address and per day, and asks for a small proof of work before it sends an email. The Vercel firewall limits `/api` per visitor and challenges bots.

**Backend on a Linux server.** Copy `.env.example` to `.env`, build `frontend/dist`, then `docker compose up -d --scale web=4`. The compose file has not been run yet, because Docker was not installed where it was written. To connect the Vercel site to it, add a rewrite from `/api/:path*` to the server in `vercel.json` (above the existing one), set `VITE_WS_URL=wss://your-server` in Vercel, and add the Vercel address to `ALLOWED_ORIGINS`.

## Limits worth knowing

- Severity comes from how large a pothole looks in the frame. Depth is not measured, and the 3D depth is illustrative.
- The flat road needs a camera that moves forward with a clear view. Other clips still get detections.
- The detector can mistake puddles, shadows, roadside gravel or parts of the vehicle for potholes. Mark those "Not a pothole" and they leave the counts.

The sample clip is cut from free footage on [Pexels](https://www.pexels.com/license/).
