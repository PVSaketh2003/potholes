"""Used by `ops/stack.sh mail` and `online`: saves the mail account in .env, but only once a test email has gone out."""
import os
import re
import smtplib
import ssl
import sys
from email.message import EmailMessage

import certifi

user, password = os.environ["MAIL_USER"], os.environ["MAIL_PASSWORD"]
if not re.fullmatch(r"[\w.+-]+@[\w-]+(\.[\w-]+)+", user) or not re.fullmatch(r"[A-Za-z0-9]{8,64}", password):
    sys.exit("Nothing saved: that is not an email address and an app password (16 letters).")
try:
    with smtplib.SMTP(os.environ.get("EMAIL_HOST", "smtp.gmail.com"), int(os.environ.get("EMAIL_PORT", "587")), timeout=15) as s:
        s.starttls(context=ssl.create_default_context(cafile=certifi.where()))
        s.login(user, password)
        note = EmailMessage()
        note["From"], note["To"], note["Subject"] = f"Potholes <{user}>", user, "Potholes can send email"
        note.set_content("This is a test from your Potholes setup. Sign-in codes will be sent from this address.\n")
        s.send_message(note)
except smtplib.SMTPAuthenticationError:
    sys.exit("Nothing saved: Gmail refused it. Use an app password from https://myaccount.google.com/apppasswords, not your normal password.")
except (smtplib.SMTPException, OSError) as exc:
    sys.exit(f"Nothing saved: the mail server could not be reached ({type(exc).__name__}).")
path = sys.argv[1]
text = open(path).read()
for key, value in (("EMAIL_HOST_USER", user), ("EMAIL_HOST_PASSWORD", password)):
    text = re.sub(rf"^{key}=.*\n?", "", text, flags=re.M).rstrip("\n") + f"\n{key}={value}\n"
with open(path, "w") as f:
    f.write(text)
os.chmod(path, 0o600)
print(f"Gmail accepted it. A test email is on its way to {user}.")
