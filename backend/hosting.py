"""Public build can start before provisioning. Never expose business routes without auth."""
import os
from pathlib import Path

from runtime_mode import MODE

if MODE == "live":
    from server import app
elif MODE == "demo":
    from sandbox import create_demo_app
    app = create_demo_app(Path(os.environ["CAIS_FRONTEND_DIR"]))
else:
    from fastapi import FastAPI
    from fastapi.responses import JSONResponse
    from web import CaisFrontend

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/api/health")
    def health():
        return {"status": "maintenance"}

    @app.get("/api/ready")
    def ready():
        return JSONResponse({"status": "unavailable"}, status_code=503)

    @app.get("/api/clerk/config")
    def config():
        return JSONResponse({"enabled": False, "maintenance": True}, headers={"Cache-Control": "no-store"})

    root = Path(os.environ["CAIS_FRONTEND_DIR"])
    if not (root / "index.html").is_file():
        raise RuntimeError("Missing frontend build")
    app.mount("/", CaisFrontend(directory=root, html=True))
