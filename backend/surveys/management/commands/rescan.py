from django.core.management.base import BaseCommand

from surveys import live, tasks
from surveys.models import Survey
from surveys.views import touch


class Command(BaseCommand):
    help = "Scan finished surveys again, for example after the detector improves. Skips any that people have marked up."

    def handle(self, **_):
        marked = Survey.objects.exclude(potholes__state="open").filter(potholes__isnull=False).values("pk")
        for s in Survey.objects.filter(status="done").exclude(pk__in=marked):
            Survey.objects.filter(pk=s.pk).update(status="queued", stage="Waiting for a free detector", progress=0, attempts=0, has_annotated=False)
            touch(s)
            tasks.scan.delay(str(s.pk))
            live.publish(s, "changed", status="queued")
            self.stdout.write(f"queued {s.name}")
