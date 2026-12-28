import os

from django.core.asgi import get_asgi_application

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
django_app = get_asgi_application()

from channels.routing import ProtocolTypeRouter, URLRouter  # noqa: E402
from django.urls import path  # noqa: E402

from core import telemetry  # noqa: E402
from surveys.assistant import AssistantConsumer  # noqa: E402
from surveys.consumers import LiveConsumer  # noqa: E402

telemetry.setup("web")
application = ProtocolTypeRouter({
    "http": django_app,
    "websocket": URLRouter([
        path("ws/live", LiveConsumer.as_asgi()),
        path("ws/assistant/<uuid:pk>", AssistantConsumer.as_asgi()),
    ]),
})
