"""Run from backend using python -m pytest tests/test_demo_runtime.py.

Load the sandbox in a separate process, never pointing at the developer's DB.
"""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile



def test_separated_modes():
    from runtime_mode import LIVE_KEYS, mode
    live = {k: "provided" for k in LIVE_KEYS}
    assert mode({}) == "maintenance"
    assert mode({"CAIS_DEMO_KEY": "provided"}) == "demo"
    for k in live:
        assert mode({k: "provided", "CAIS_DEMO_KEY": "provided"}) == "maintenance"
    assert mode({**live, "CAIS_DEMO_KEY": "provided"}) == "live"


def test_demo_process():
    from runtime_mode import LIVE_KEYS
    env = {**os.environ, **dict.fromkeys(LIVE_KEYS, "")}
    subprocess.run([sys.executable, str(Path(__file__).resolve())], env=env,
                   cwd=Path(__file__).resolve().parents[1], check=True, timeout=45)


def run(root):
    from cryptography.fernet import Fernet
    from fastapi.testclient import TestClient
    os.environ["CAIS_DEMO_KEY"] = Fernet.generate_key().decode()
    os.environ["CAIS_FRONTEND_DIR"] = str(root)
    from sandbox import create_demo_app
    from core import client
    assert client is None

    def browser():
        return TestClient(create_demo_app(root), base_url="https://testserver")

    class Copy:
        def __init__(self):
            self.browser = browser()
            self.state = None

        def send(self, path, method="GET", body=None, error=None):
            response = self.browser.post("/api/demo", headers={"X-Cais-Demo": "1"},
                    json={"method": method, "path": path, "state": self.state, "body": body})
            assert response.status_code == (error or 200), (path, response.status_code)
            if error:
                return
            data = response.json()
            self.state = data["state"] or self.state
            raw = base64.b64decode(data["content"])
            return json.loads(raw) if data["type"].startswith("application/json") else raw

    a, b = Copy(), Copy()
    assert a.browser.get("/api/ready").json() == {"status": "demo", "production_ready": False}
    assert a.browser.get("/api/orders").status_code == 404
    assert a.browser.post("/api/demo", json={}).status_code == 403
    a.send("/dashboard", error=401)
    me = a.send("/me")
    assert b.send("/me")["tenant"]["id"] != me["tenant"]["id"]
    assert a.send("/dashboard")["counts"]["open"] == 11
    assert a.send("/customers")["total"] == 8
    assert a.send("/suppliers")["total"] == 5
    assert a.send("/products")["total"] == 10
    assert len(a.send("/workspace")["members"]) == 3
    assert len(a.send("/quotes")["items"]) == 2
    assert len(a.send("/orders")["items"]) == 14
    assert a.send("/dashboard")["counts"]["blocked"] == 1
    original = b.state
    b.state = a.state
    b.send("/me", error=401)
    b.state = original[:30] + ("A" if original[30] != "A" else "B") + original[31:]
    b.send("/me", error=401)
    b.state = original
    for route in ["/platform/overview", "/integration/keys", "/public/portal", "/clerk/config"]:
        a.send(route, error=404)
    a.send("/team/invites", "POST", {}, error=404)
    a.send("/../me", error=400)
    quote = a.send("/quotes")["items"][0]
    convert = "/quotes/" + quote["id"] + "/convert"
    action = {"expected_updated_at": quote["updated_at"]}
    order = a.send(convert, "POST", action)
    assert a.send(convert, "POST", action)["id"] == order["id"]
    route = "/orders/" + order["id"]
    b.send(route, error=404)
    assert a.send(route + "/pdf").startswith(b"%PDF")
    movement = {"amount_cents": 100, "kind": "payment", "method": "card",
                "expected_updated_at": order["updated_at"], "request_id": "test-payment-id-12345"}
    a.send(route + "/payments", "POST", movement)
    a.send(route + "/payments", "POST", movement)
    a.send(route + "/notes", "POST", {"text": "Demonstração de persistência"})
    assert b.send("/dashboard")["counts"]["total"] == 14
    # Fresh ASGI app, no cached database, same browser cookie and sealed copy.
    fresh = browser()
    fresh.cookies.update(a.browser.cookies)
    a.browser = fresh
    assert a.send("/dashboard")["counts"]["total"] == 15
    detail = a.send(route)
    assert len(detail["payment_movements"]) == 1
    assert any("persistência" in event["text"] for event in detail["events"])
    assert len(a.send("/workspace/backup")["collections"]["orders"]) == 15


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        (root / "index.html").write_text("<title>Cais</title>")
        run(root)
