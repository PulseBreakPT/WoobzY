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


def cargo():
    """O Cais Carga avisa: saiu, entregue, falhou. As regras das Entregas mantêm-se."""
    import httpx
    from mongomock_motor import AsyncMongoMockClient
    from advanced import make_token
    from cargo import router
    from core import now_iso
    from demo_store import store
    from sandbox import business_routes, seed
    from tests.flow_scenarios import World
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    store.current.set(AsyncMongoMockClient()["cargo"])
    loop.run_until_complete(seed())
    app = business_routes()
    app.include_router(router)
    http = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")

    def send(path, method="GET", body=None, error=None):
        response = loop.run_until_complete(http.request(method, "/api" + path, json=body))
        assert response.status_code == error if error else response.status_code < 300, (path, response.status_code, response.text)
        return None if error else response.json()
    w = World(send)
    (token, digest), (reader, other) = make_token(), make_token()
    base = {"tenant_id": w.tenant["id"], "env": "preview", "expires_at": "2999-01-01"}
    loop.run_until_complete(store.integration_keys.insert_many([{**base, "id": "k1", "name": "Cais Carga", "token_hash": digest, "cargo": True}, {**base, "id": "k2", "token_hash": other, "cargo": False}]))

    def call(method, secret, body=None):
        return loop.run_until_complete(http.request(method, "/api/integration/cargo", json=body, headers={"Authorization": "Bearer " + secret}))
    # Desligado na empresa, chave só de leitura, chave errada: ninguém entra.
    assert call("GET", token).status_code == 404
    loop.run_until_complete(store.tenants.update_one({"id": w.tenant["id"]}, {"$set": {"module_flags.integration": True}}))
    assert call("GET", token).json()["service"] == "woobzy"
    assert call("GET", reader).status_code == call("GET", "x" * 43).status_code == 404
    count = iter(range(1000))

    def tell(kind, order, items=(), error=None, **more):
        body = {"id": f"{'c' * 36}-{'s' * 36}-{next(count)}-{kind}", "order": order["number"], "type": kind, "at": now_iso(), "vehicle": "Furgão, AA-00-AA", "driver": "Rita",
                "items": [{"code": c, "name": n, "qty": q} for c, n, q in items], **more}
        answer = call("POST", token, body)
        assert answer.status_code == (error or 200), answer.text
        return answer.json(), body

    mesa, cadeira = w.product("Mesa"), w.product("Cadeira")

    def order(received=True):
        made = w.order([{**w.line(mesa, 2), "ean13": "2000000000053"}, w.line(cadeira, 4)], delivery_required=True, delivery_address="Rua A, Porto")
        if received:
            w.receive(made["id"], 0, 2)
            w.receive(made["id"], 1, 4)
        return made

    def ships(o):
        return w.get(o["id"])["shipments"]

    def lines(o):
        return [i["delivered_qty"] for i in w.get(o["id"])["order"]["items"]]
    both = [("2000000000053", "Outro nome", 2), ("", "cadeira", 4)]
    # Sai com tudo, entrega com uma cadeira a menos: essa fica por entregar. Repetir o aviso não conta duas vezes.
    a = order()
    assert tell("out", a, both)[0] == {"result": "done"} and [s["state"] for s in ships(a)] == ["out"]
    assert tell("out", a, both)[0]["result"] == "same"
    answer, body = tell("delivered", a, [both[0], ("", "Cadeira", 3)], receiver="Ana", signature="1,2 3,4;5,6", damaged="1 × Mesa", note="Deixado na loja")
    assert answer == {"result": "done"} and lines(a) == [2, 3]
    assert call("POST", token, body).json() == {"result": "same"} and lines(a) == [2, 3]
    proof = ships(a)[0]["proof"]
    assert (proof["name"], proof["by"], proof["signature"]) == ("Ana", "Cais Carga", "1,2 3,4;5,6")
    texts = " | ".join(e["text"] for e in w.get(a["id"])["events"])
    assert "danificado: 1 × Mesa" in texts and "fica por entregar: 1 × Cadeira" in texts and "Deixado na loja" in texts
    # O resto segue noutra volta e fecha a entrega.
    assert tell("delivered", a, [("", "Cadeira", 1)], receiver="Ana")[0] == {"result": "done"} and lines(a) == [2, 4]
    assert w.get(a["id"])["order"]["delivery_completed"]
    # Falhou: conta como tentativa e volta a ficar por marcar.
    b = order()
    tell("out", b, both)
    assert tell("failed", b, note="Fechado")[0] == {"result": "done"}
    assert (ships(b)[0]["state"], ships(b)[0]["attempts"][0]["reason"]) == ("scheduled", "Fechado")
    # O que não bate certo não se adivinha: fica escrito para uma pessoa acabar.
    c = order(received=False)
    assert "recebidas" in tell("delivered", c, both, receiver="Ana")[0]["reason"] and lines(c) == [0, 0]
    d = order()
    for items, word in (([("", "Sofá", 1)], "Sofá"), ([("", "Cadeira", 9)], "mais 5"), ([("", "Cadeira", 0)], "Nenhum artigo")):
        answer = tell("delivered", d, items, receiver="Ana")[0]
        assert answer["result"] == "review" and word in answer["reason"], answer
    assert lines(d) == [0, 0] and not ships(d)
    assert sum("Falta acabar aqui" in e["text"] for e in w.get(d["id"])["events"]) == 3
    assert tell("out", {"number": "NADA-1"}, both)[0]["result"] == "review"
    tell("delivered", d, both, error=422, signature="<svg>")
    # Voltas: hora a que chega, dias com veículo a passar perto e prazo da chave.
    from datetime import datetime, timedelta, timezone
    day = lambda n: (datetime.now(timezone.utc) + timedelta(days=n)).date().isoformat()

    def runs(rows, error=200, secret=token):
        answer = loop.run_until_complete(http.post("/api/integration/cargo/runs", json={"runs": rows}, headers={"Authorization": "Bearer " + secret}))
        assert answer.status_code == error, answer.text
    e = order()
    run = {"id": "r1", "name": "Norte", "date": day(0), "start": "08:00", "vehicle": "Furgão", "driver": "Rita", "state": "out", "late": 20, "back": "18:00",
           "stops": [{"order": "", "post": "4000-100", "eta": "10:00", "state": "done"}, {"order": "", "post": "4000-200", "eta": "10:40", "state": "wait"},
                     {"order": e["number"], "post": "4000-300", "eta": "11:20", "told": "11:00", "state": "wait"}]}
    later = {"id": "r2", "date": day(3), "state": "planned", "open": True, "free": 60, "kg": 400, "vehicle": "Camião", "stops": [{"post": "4000-001", "eta": "09:30"}]}
    runs([run, later, {**later, "id": "r3", "date": day(4), "stops": [{"post": "4009-001"}]}, {**later, "id": "r4", "date": day(5), "open": False},
          {**later, "id": "r5", "date": day(6), "stops": [{"post": "1000-001"}]}, {**later, "id": "r6", "date": day(4), "free": 90, "stops": [{"post": "4000"}]}])
    runs([run], 404, reader)
    runs([{**run, "stops": [{"eta": "25:00"}]}], 422)
    truck = w.get(e["id"])["truck"]
    assert (truck["eta"], truck["told"], truck["before"], truck["old"], truck["driver"]) == ("11:20", "11:00", 1, False, "Rita")
    assert w.get(d["id"])["truck"] is None
    ask = lambda address: send("/order-assistance/plan", "POST", {"items": [], "delivery_required": True, "delivery_address": address})["near"]
    assert [(r["date"], r["same"], r["free"]) for r in ask("Rua 1234, 4000-555 Porto")] == [(day(3), True, 60), (day(4), True, 90)]
    assert ask("Rua sem código 1234") == [] and ask("Praça, 1000-200 Lisboa")[0]["date"] == day(6)
    # Notícias velhas: a hora fica marcada e não se propõem datas.
    old = (datetime.now(timezone.utc) - timedelta(hours=30)).isoformat()
    loop.run_until_complete(store.cargo_runs.update_many({}, {"$set": {"at": old}}))
    assert w.get(e["id"])["truck"]["old"] and ask("Rua A, 4000-555 Porto") == []
    # Renovar: chave nova com as mesmas permissões, a antiga ainda vale uma semana.
    from cargo_runs import key_warning
    from authz import Principal
    boss = Principal(user_id="x", email="", name="x", role="admin", team_id=None, notify={}, tenant=w.tenant)
    warn = lambda: loop.run_until_complete(key_warning(boss))
    assert warn() is None
    loop.run_until_complete(store.integration_keys.update_one({"id": "k1"}, {"$set": {"expires_at": day(5) + "T00:00:00+00:00"}}))
    assert warn()["id"] == "k1" and not warn()["expired"]
    from integration import key_renew
    boss.tenant = {**boss.tenant, "module_flags": {"integration": True}}
    made = loop.run_until_complete(key_renew("k1", boss))
    assert made["cargo"] and call("GET", made["token"]).json()["expires_at"] == made["expires_at"] and call("GET", token).status_code == 200 and warn() is None


def child(which, env, tmp_path):
    clean = {k: v for k, v in os.environ.items() if k not in (*LIVE, "MONGO_URL", "CAIS_DEMO_KEY")}
    result = subprocess.run([sys.executable, __file__, which], cwd=ROOT, capture_output=True, text=True, timeout=180,
                            env={**clean, **env, "FLOW_ROOT": str(tmp_path), "PYTHONPATH": str(ROOT), "PYTHONDONTWRITEBYTECODE": "1"})
    assert result.returncode == 0, result.stdout[-1500:] + result.stderr[-6000:]


def test_cargo_notices(tmp_path):
    from cryptography.fernet import Fernet
    child("cargo", {"CAIS_DEMO_KEY": Fernet.generate_key().decode()}, tmp_path)


def test_flows_in_demo(tmp_path):
    from cryptography.fernet import Fernet
    child("demo", {"CAIS_DEMO_KEY": Fernet.generate_key().decode()}, tmp_path)


@pytest.mark.skipif(not os.environ.get("CAIS_TEST_MONGO_URL"), reason="sem MongoDB de teste (CAIS_TEST_MONGO_URL)")
def test_flows_on_mongodb(tmp_path):
    child("live", {**LIVE, "MONGO_URL": os.environ["CAIS_TEST_MONGO_URL"]}, tmp_path)


if __name__ == "__main__":
    {"demo": demo, "live": live, "cargo": cargo}[sys.argv[1]]()
