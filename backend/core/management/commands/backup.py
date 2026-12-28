from django.core.management.base import BaseCommand

from core.tasks import backup_database


class Command(BaseCommand):
    help = "Back up the database now."

    def handle(self, **_):
        self.stdout.write(str(backup_database()))
