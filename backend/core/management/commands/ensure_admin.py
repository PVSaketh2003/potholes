import os

from django.core.management.base import BaseCommand

from core.models import Role, User


class Command(BaseCommand):
    help = "Create the first admin from ADMIN_EMAIL and ADMIN_PASSWORD, once."

    def handle(self, **_):
        email = os.environ.get("ADMIN_EMAIL")
        if email and not User.objects.filter(role=Role.ADMIN).exists():
            User.objects.create_user(email, os.environ["ADMIN_PASSWORD"], name="Admin", role=Role.ADMIN)
            self.stdout.write(f"Created admin {email}")
