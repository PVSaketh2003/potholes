"""Survey files live in shared storage, so any server can hand out any file."""
import re
import tempfile
from contextlib import contextmanager
from pathlib import Path

from django.conf import settings
from django.core.files import File
from django.core.files.storage import default_storage
from django.http import HttpResponse, HttpResponseRedirect

NAMES = re.compile(r"video\.mp4|poster\.webp|annotated\.mp4|detections\.json|thumbs/\d{1,6}\.webp|strip/\d{1,5}\.webp")


def key(pk, name):
    return f"surveys/{pk}/{name}"


def save(pk, name, path):
    k = key(pk, name)
    if default_storage.exists(k):
        default_storage.delete(k)
    with open(path, "rb") as f:
        default_storage.save(k, File(f))


@contextmanager
def local_copy(name):
    """A path on this machine for tools such as ffmpeg, downloading only if storage is remote."""
    try:
        yield default_storage.path(name)
    except NotImplementedError:
        with tempfile.NamedTemporaryFile(suffix=Path(name).suffix) as tmp, default_storage.open(name) as src:
            for chunk in iter(lambda: src.read(1 << 20), b""):
                tmp.write(chunk)
            tmp.flush()
            yield tmp.name


def purge(pk, *folders):
    for folder in folders or ("thumbs", "strip", ""):
        prefix = key(pk, folder).rstrip("/")
        try:
            _, names = default_storage.listdir(prefix)
        except FileNotFoundError:
            continue
        for n in names:
            default_storage.delete(f"{prefix}/{n}")


def serve(pk, name, download_as=None):
    """Hand the transfer to the load balancer (or bucket) so app servers never stream video."""
    k = key(pk, name)
    try:
        default_storage.path(k)
    except NotImplementedError:
        params = {"ResponseContentDisposition": f'attachment; filename="{download_as}"'} if download_as else None
        return HttpResponseRedirect(default_storage.url(k, parameters=params))
    response = HttpResponse()
    del response["Content-Type"]
    response["X-Accel-Redirect"] = f"/{k}"
    response["Cache-Control"] = "private, no-cache"  # checked with us each time, so nothing opens from the cache after signing out
    if download_as:
        response["Content-Disposition"] = f'attachment; filename="{download_as}"'
    return response
