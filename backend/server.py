"""Command-line entry point that starts the Python web server.

Loads the project .env, validates settings and PORT, and starts Uvicorn using
the app factory in backend/api.py. It listens on loopback for local use or an
HTTPS reverse proxy. --reload is intended for development only.
Run from the repo root with: python -m backend.server."""

import argparse
import os

from dotenv import load_dotenv
import uvicorn

from .config import ROOT, Settings


def main():
    """Load startup configuration and start the loopback ASGI server."""
    parser = argparse.ArgumentParser(description="Clarity Python web backend")
    parser.add_argument("--reload", action="store_true")
    args = parser.parse_args()
    load_dotenv(ROOT / ".env", override=False)
    Settings.from_env()  # Validate before starting the listener.
    port = int(os.getenv("PORT", "3001"))
    if not 1 <= port <= 65535:
        parser.error("PORT must be between 1 and 65535")
    # The factory builds the app in Uvicorn. Do not trust forwarded headers here;
    # browser-facing HTTPS origins are explicitly configured with ALLOWED_ORIGINS.
    # Disable access logs so request paths are not automatically retained.
    uvicorn.run("backend.api:create_app", factory=True, host="127.0.0.1", port=port,
                reload=args.reload, proxy_headers=False, access_log=False)


if __name__ == "__main__":
    main()
