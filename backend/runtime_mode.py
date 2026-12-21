"""One startup mode per process. Partial live configuration always fails closed."""
import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).parent / ".env")
LIVE_KEYS = ("MONGO_URL", "DB_NAME", "CLERK_SECRET_KEY", "CLERK_PUBLISHABLE_KEY")


def mode(env):
    if all(env.get(key, "").strip() for key in LIVE_KEYS):
        return "live"
    if env.get("CAIS_DEMO_KEY") and not any(env.get(k) for k in LIVE_KEYS):
        return "demo"
    return "maintenance"


MODE = mode(os.environ)
