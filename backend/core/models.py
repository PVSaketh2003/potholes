import uuid

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.db import models


class Role(models.TextChoices):
    ADMIN = "admin"          # everything, plus people and system health
    INSPECTOR = "inspector"  # uploads footage and manages their own surveys
    VIEWER = "viewer"        # reads every survey, changes nothing


class UserManager(BaseUserManager):
    def create_user(self, email, password, **extra):
        user = self.model(email=email.strip().lower(), **extra)
        user.set_password(password)
        user.save(using="default")
        return user


class User(AbstractBaseUser):
    email = models.EmailField(unique=True)
    name = models.CharField(max_length=80)
    role = models.CharField(max_length=10, choices=Role.choices, default=Role.INSPECTOR)
    is_active = models.BooleanField(default=True)
    joined = models.DateTimeField(auto_now_add=True)

    USERNAME_FIELD = "email"
    objects = UserManager()

    @property
    def sees_all(self):
        return self.role in (Role.ADMIN, Role.VIEWER)

    def public(self):
        return {"id": self.pk, "email": self.email, "name": self.name, "role": self.role}


class Login(models.Model):
    """One signed-in browser. Deleting the row stops its refresh token from working."""
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(User, on_delete=models.CASCADE, related_name="logins")
    created = models.DateTimeField(auto_now_add=True)
    expires = models.DateTimeField()
