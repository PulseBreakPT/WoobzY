from pathlib import Path
from unittest import TestCase
from tempfile import TemporaryDirectory
from fastapi import FastAPI
from fastapi.testclient import TestClient
from web import CaisFrontend

class DeploymentTests(TestCase):
    def test_ui_routes_and_missing_api(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "index.html").write_text("<title>Cais</title>")
            (root / "assets").mkdir()
            (root / "assets" / "app.js").write_text("const cais = 1;")
            app = FastAPI()
            @app.get("/api/health")
            def health():
                return {"status": "ok"}
            app.mount("/", CaisFrontend(directory=root, html=True))
            with TestClient(app) as client:
                for path in ("/", "/sign-in", "/sign-in/factor-one", "/sign-up"):
                    response = client.get(path)
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.headers["cache-control"], "no-cache")
                    self.assertIn("<title>Cais</title>", response.text)
                self.assertEqual(client.get("/assets/app.js").status_code, 200)
                self.assertEqual(client.get("/assets/missing.js").status_code, 404)
                self.assertEqual(client.get("/api/missing").status_code, 404)
                self.assertEqual(client.get("/api/health").json(), {"status": "ok"})
                self.assertEqual(client.get("/README.md").status_code, 404)
