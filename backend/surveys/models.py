import uuid

from django.conf import settings
from django.contrib.postgres.indexes import GinIndex
from django.db import models
from django.db.models import Count, Q


class SurveyQuerySet(models.QuerySet):
    def visible_to(self, user):
        return self if user.sees_all else self.filter(owner=user)

    def with_counts(self):
        """Owner and pothole counts in the same query, so a page of surveys costs one query, not N+1."""
        live = ~Q(potholes__state="dismissed")
        return self.select_related("owner").annotate(
            total=Count("potholes", filter=live),
            **{s: Count("potholes", filter=live & Q(potholes__severity=s)) for s in ("high", "medium", "low")})


class Survey(models.Model):
    class Status(models.TextChoices):
        QUEUED = "queued"
        RUNNING = "running"
        DONE = "done"
        ERROR = "error"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="surveys")
    name = models.CharField(max_length=120)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.QUEUED)
    stage = models.CharField(max_length=80, default="Waiting for a free detector")
    error = models.CharField(max_length=300, blank=True)
    progress = models.FloatField(default=0)
    attempts = models.PositiveSmallIntegerField(default=0)
    source = models.CharField(max_length=200)
    fps = models.FloatField(default=0)
    width = models.IntegerField(default=0)
    height = models.IntegerField(default=0)
    duration = models.FloatField(default=0)
    score = models.IntegerField(null=True)
    strip_tiles = models.IntegerField(default=0)
    strip_length = models.IntegerField(default=0)
    has_annotated = models.BooleanField(default=False)
    created = models.DateTimeField(auto_now_add=True)
    updated = models.DateTimeField(auto_now=True)

    objects = SurveyQuerySet.as_manager()

    class Meta:
        indexes = [
            models.Index(fields=["-created", "-id"], name="survey_recent"),
            models.Index(fields=["owner", "-created", "-id"], name="survey_owner_recent"),
            models.Index(fields=["status", "updated"], name="survey_status_updated"),
            GinIndex(fields=["name"], opclasses=["gin_trgm_ops"], name="survey_name_search"),
        ]


class Pothole(models.Model):
    class State(models.TextChoices):
        OPEN = "open"
        REPORTED = "reported"
        REPAIRED = "repaired"
        DISMISSED = "dismissed"  # not a pothole

    survey = models.ForeignKey(Survey, on_delete=models.CASCADE, related_name="potholes")
    number = models.IntegerField()
    severity = models.CharField(max_length=6)
    state = models.CharField(max_length=9, choices=State.choices, default=State.OPEN)
    first_t = models.FloatField()
    peak_t = models.FloatField()
    last_t = models.FloatField()
    confidence = models.FloatField()
    area = models.FloatField()  # largest share of the frame it filled
    x = models.FloatField()  # 0 = left edge of view, 1 = right
    strip = models.JSONField(null=True)  # [x, y, w, h] on the unrolled road, in pixels

    class Meta:
        constraints = [models.UniqueConstraint(fields=["survey", "number"], name="pothole_number")]
        indexes = [models.Index(fields=["survey", "severity", "number"], name="pothole_filter")]

    def public(self):
        return {k: getattr(self, k) for k in (
            "number", "severity", "state", "first_t", "peak_t", "last_t", "confidence", "area", "x", "strip")}
