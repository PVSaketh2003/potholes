# One image for every backend role. docker build --target web|worker
FROM python:3.13-slim AS web
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/* && useradd -m app
WORKDIR /app/backend
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
USER app
EXPOSE 8000
HEALTHCHECK CMD curl -fsS -H 'Host: localhost' http://127.0.0.1:8000/readyz || exit 1
CMD ["uvicorn", "config.asgi:application", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--timeout-graceful-shutdown", "8"]

FROM web AS worker
USER root
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg postgresql-client libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
COPY requirements-worker.txt .
RUN pip install --no-cache-dir --extra-index-url https://download.pytorch.org/whl/cpu -r requirements-worker.txt
USER app
HEALTHCHECK NONE
CMD ["celery", "-A", "config", "worker", "-Q", "scan", "--pool=solo"]
