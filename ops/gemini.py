"""Used by `ops/stack.sh gemini`: saves the Gemini key in .env, but only once Google accepts it."""
import os
import re
import sys

from google import genai

key = os.environ["NEW_KEY"]
if not re.fullmatch(r"[A-Za-z0-9._-]{20,200}", key):
    sys.exit("Nothing saved: that does not look like a Gemini API key.")
try:
    next(iter(genai.Client(api_key=key).models.list()))
except Exception as exc:
    sys.exit(f"Nothing saved: Google did not accept the key ({type(exc).__name__}).")
path = sys.argv[1]
text = re.sub(r"^GEMINI_API_KEY=.*\n?", "", open(path).read(), flags=re.M).rstrip("\n") + f"\nGEMINI_API_KEY={key}\n"
with open(path, "w") as f:
    f.write(text)
os.chmod(path, 0o600)
