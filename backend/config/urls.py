from django.urls import path

from core import views as core
from surveys import assistant, views as surveys

urlpatterns = [
    path("healthz", core.healthz),
    path("readyz", core.readyz),
    path("api/session", core.session),
    path("api/code", core.code),
    path("api/verify", core.verify),
    path("api/login", core.login),
    path("api/logout", core.logout),
    path("api/ws-ticket", core.ws_ticket),
    path("api/caption", assistant.caption),
    path("api/users", core.users),
    path("api/users/<int:pk>", core.user_detail),
    path("api/ops", core.ops),
    path("api/surveys", surveys.surveys),
    path("api/may-upload", surveys.may_upload),
    path("api/surveys/<uuid:pk>", surveys.survey_detail),
    path("api/surveys/<uuid:pk>/potholes", surveys.potholes),
    path("api/surveys/<uuid:pk>/potholes/<int:number>", surveys.pothole_detail),
    path("api/surveys/<uuid:pk>/report.csv", surveys.report_csv),
    path("api/surveys/<uuid:pk>/files/<path:name>", surveys.file),
]
handler404 = "core.http.not_found"
handler500 = "core.http.server_error"
