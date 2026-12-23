import asyncio
import base64
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
LIVE = {"DB_NAME": "cais_test_flows", "CLERK_SECRET_KEY": "sk_test_local", "CLERK_PUBLISHABLE_KEY": "pk_test_local"}


def demo():
    from fastapi.testclient import TestClient
    from sandbox import create_demo_app
    from tests.flow_scenarios import run
    build = Path(os.environ["FLOW_ROOT"])
    (build / "index.html").write_text("<html></html>")
    browser, state = TestClient(create_demo_app(build), base_url="https://testserver"), {"v": None}

    def send(path, method="GET", body=None, error=None):
        response = browser.post("/api/demo", headers={"X-Cais-Demo": "1"}, json={"method": method, "path": path, "state": state["v"], "body": body})
        assert response.status_code == (error or 200), (path, response.status_code, response.text)
        if error:
            return None
        data = response.json()
        state["v"] = data["state"] or state["v"]
        raw = base64.b64decode(data["content"])
        return json.loads(raw) if data["type"].startswith("application/json") else raw
    send("/me")
    run(send)


async def prepare():
    """Base de testes própria, com o mesmo exemplo de partida da demonstração."""
    from authz import current_user
    from core import client, db, new_id, now_iso
    from demo_examples import populate_examples
    from routes_workspace import OnboardingIn, onboarding
    from server import app, create_indexes
    assert db.name.startswith("cais_test_")
    await client.drop_database(db.name)
    await create_indexes()
    from uow import stock_enabled
    assert stock_enabled(), "o MongoDB de teste tem de ser um replica set"
    from authz import env_name
    user = {"name": "Alex", "email": "alex@example.test", "user_id": new_id(), "tenant_id": None, "demo_owner": True, "env": env_name(), "created_at": now_iso()}
    await db.users.insert_one(dict(user))
    tenant = await onboarding(OnboardingIn(name="Teste", sector="retail", demo=True), user)
    for name, role in (("Inês", "manager"), ("Tomás", "member")):
        await db.users.insert_one({"name": name, "user_id": new_id(), "tenant_id": tenant["id"], "role": role, "email": role + "@example.test", "env": env_name(), "created_at": now_iso()})
    await populate_examples(tenant["id"])

    async def owner():
        return await db.users.find_one({"demo_owner": True}, {"_id": 0})
    app.dependency_overrides[current_user] = owner
    return app


def live():
    import httpx
    from tests.flow_scenarios import key, run
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    app = loop.run_until_complete(prepare())
    http = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test", timeout=60)

    def send(path, method="GET", body=None, error=None):
        response = loop.run_until_complete(http.request(method, "/api" + path, json=body))
        ok = response.status_code == error if error else response.status_code < 300
        assert ok, (path, response.status_code, response.text)
        if error:
            return None
        return response.json() if response.headers["content-type"].startswith("application/json") else response.content
    w = run(send)

    async def together(calls):
        return await asyncio.gather(*(http.post("/api" + path, json=body) for path, body in calls))

    # Vinte pessoas a tirar do mesmo stock: ninguém leva o que já não há.
    p = w.product("Corrida")
    send(f"/stock/{p['id']}/entry", "POST", {"location_id": w.place, "qty": 7, "request_id": key()})
    bodies = [{"title": "Corrida", "customer_id": w.customer, "items": [w.line(p, 1)], "status_id": w.open_status, "priority_id": w.priority, "location_id": w.place,
               "request_id": key(), "use_stock": True} for _ in range(20)]
    answers = loop.run_until_complete(together([("/orders", b) for b in bodies]))
    made = [a.json() for a in answers if a.status_code == 201]
    assert all(a.status_code in (201, 409) for a in answers), [a.text for a in answers if a.status_code not in (201, 409)][:2]
    taken = sum(o["items"][0]["received_qty"] for o in made)
    assert taken == min(7, len(made)) and w.stock(p["id"]) == (7, taken, 7 - taken)
    assert len({o["number"] for o in made}) == len(made)
    print("corrida:", len(made), "criadas,", taken, "separadas")
    # O mesmo pedido enviado cinco vezes ao mesmo tempo cria uma encomenda.
    same = {**bodies[0], "request_id": key(), "use_stock": False}
    ids = {a.json()["id"] for a in loop.run_until_complete(together([("/orders", same)] * 5)) if a.status_code == 201}
    assert len(ids) == 1
    # Dois registos da mesma entrega: só um conta.
    order = w.order([w.line(p, 1)])
    w.receive(order["id"], 0, 1)
    ship = w.get(order["id"])["shipments"][0]
    done = {"name": "Ana", "confirm_unpaid": True, "expected_updated_at": ship["updated_at"]}
    results = loop.run_until_complete(together([(f"/shipments/{ship['id']}/done", {**done, "request_id": key()}) for _ in range(4)]))
    assert sorted(r.status_code for r in results) == [200, 409, 409, 409]

    async def failure():
        """Uma falha a meio não deixa metade gravada."""
        import routes_stock
        real = routes_stock.save_order

        async def broken(*a, **k):
            raise RuntimeError("falha simulada")
        routes_stock.save_order = broken
        try:
            await http.post("/api/orders", json={**bodies[0], "request_id": key(), "title": "Metade"})
        except RuntimeError:
            pass
        finally:
            routes_stock.save_order = real
    # Garante que há stock para a operação chegar ao ponto da falha.
    send(f"/stock/{p['id']}/entry", "POST", {"location_id": w.place, "qty": 5, "request_id": key()})
    before = w.stock(p["id"])
    loop.run_until_complete(failure())
    assert w.stock(p["id"]) == before and not [o for o in send("/orders?q=Metade")["items"]]
    from core import client, db
    loop.run_until_complete(client.drop_database(db.name))


def child(which, env, tmp_path):
    clean = {k: v for k, v in os.environ.items() if k not in (*LIVE, "MONGO_URL", "CAIS_DEMO_KEY")}
    result = subprocess.run([sys.executable, __file__, which], cwd=ROOT, capture_output=True, text=True, timeout=180,
                            env={**clean, **env, "FLOW_ROOT": str(tmp_path), "PYTHONPATH": str(ROOT), "PYTHONDONTWRITEBYTECODE": "1"})
    assert result.returncode == 0, result.stdout[-1500:] + result.stderr[-6000:]


def test_flows_in_demo(tmp_path):
    from cryptography.fernet import Fernet
    child("demo", {"CAIS_DEMO_KEY": Fernet.generate_key().decode()}, tmp_path)


@pytest.mark.skipif(not os.environ.get("CAIS_TEST_MONGO_URL"), reason="sem MongoDB de teste (CAIS_TEST_MONGO_URL)")
def test_flows_on_mongodb(tmp_path):
    child("live", {**LIVE, "MONGO_URL": os.environ["CAIS_TEST_MONGO_URL"]}, tmp_path)


if __name__ == "__main__":
    {"demo": demo, "live": live}[sys.argv[1]]()
