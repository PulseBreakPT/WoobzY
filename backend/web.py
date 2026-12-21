"""Serve the built Cais UI without exposing source code or catching API failures."""
from pathlib import Path
from starlette.exceptions import HTTPException
from starlette.staticfiles import StaticFiles
from starlette.responses import FileResponse

class CaisFrontend(StaticFiles):
    async def get_response(self, path, scope):
        if path == "api" or path.startswith("api/"):
            raise HTTPException(404, "API route not found")
        try:
            response = await super().get_response(path, scope)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            response = None
        if response is not None and response.status_code != 404:
            if path in (".", "", "index.html"):
                response.headers["Cache-Control"] = "no-cache"
            return response
        # Clerk's path routing requires the SPA shell on direct sign-in/sign-up requests.
        if path.split("/", 1)[0] in ("sign-in", "sign-up"):
            return FileResponse(Path(self.directory) / "index.html", headers={"Cache-Control": "no-cache"})
        raise HTTPException(404, "File not found")
