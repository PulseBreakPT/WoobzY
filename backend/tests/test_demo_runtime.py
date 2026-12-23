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
    from authz import Principal
    from routes_orders import order_query
    from fastapi import HTTPException
    import asyncio

    member = Principal("a", "", "Pessoa", "member", None, {}, {"id":"fake"})
    try:
        asyncio.run(order_query(member, period="unpaid_open"))
        assert False, "member must not be able to query the financial queue"
    except HTTPException as error:
        assert error.status_code == 403
    assert client is None
    from authz import principal_for_user, require
    custom_tenant={"id":"a","member_access":"own_only","custom_roles":[{"id":"counter","name":"Balcão","permissions":["order:read","team:manage","settings:manage"]}]}
    custom_user={"user_id":"u","role":"admin","custom_role_id":"counter","location_ids":["l1"]}
    restricted=principal_for_user(custom_user,custom_tenant)
    assert restricted.role=="member" and restricted.can("order:read")
    assert not restricted.can("order:update") and not restricted.can("team:manage") and not restricted.can("settings:manage")
    assert restricted.order_scope()=={"assignee_id":"u","location_id":{"$in":["l1"]}}
    assert asyncio.run(require("order:read")(restricted)) is restricted
    try:
        asyncio.run(require("team:manage")(restricted))
        assert False,"custom cargo must not manage team"
    except HTTPException as error:
        assert error.status_code==403
    assert not principal_for_user(custom_user,{"id":"b"}).can("order:read")
    assert not principal_for_user(custom_user,{**custom_tenant,"custom_roles":[]}).can("order:read")
    assert not principal_for_user(custom_user,{**custom_tenant,"member_access":"edit_all"}).can_assign()
    assert principal_for_user({"user_id":"founder","role":"admin"},custom_tenant).can("team:manage")

    def browser():
        return TestClient(create_demo_app(root), base_url="https://testserver")

    class Copy:
        def __init__(self):
            self.browser = browser()
            self.state = None

        def send(self, path, method="GET", body=None, error=None):
            response = self.browser.post("/api/demo", headers={"X-Cais-Demo": "1"},
                    json={"method": method, "path": path, "state": self.state, "body": body})
            assert response.status_code == (error or 200), (path, response.status_code, response.text)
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
    assert a.send("/customers")["total"] == 9
    suppliers = a.send("/suppliers")
    assert suppliers["total"] == 5
    pending_total = 0
    for supplier in suppliers["items"]:
        path = "/suppliers/" + supplier["id"] + "/performance"
        performance = a.send(path)
        assert performance["complete_dated_lines"] >= max(performance["sample"], performance["lead_sample"])
        pending = performance["pending_receipts"]
        assert pending["lines"] >= pending["late"] + pending["without_date"]
        pending_total += pending["lines"]
        b.send(path, error=404)
    assert pending_total > 0
    assert a.send("/products")["total"] == 12
    assert len(a.send("/workspace")["members"]) == 3
    assert len(a.send("/quotes")["items"]) == 2
    sample_orders = a.send("/orders?limit=100")["items"]
    assert len(sample_orders) == 31
    from urllib.parse import urlencode
    existing = next(o for o in sample_orders if o["number"] == "ENC-0004")
    other = next(o for o in sample_orders if o["number"] == "ENC-0005")
    assert existing["customer_id"] == other["customer_id"]
    common = {"title":existing["title"], "reference":existing["reference"],"customer_id":existing["customer_id"]}
    fresh = a.send("/order-assistance?" + urlencode(common))
    assert existing["id"] in {o["id"] for o in fresh["duplicates"]}
    edit = a.send("/order-assistance?" + urlencode({**common,"exclude_id":existing["id"]}))
    assert edit["duplicates"] == [] and edit["members"]
    revised = a.send("/order-assistance?" + urlencode({**common,"title":other["title"],"exclude_id":existing["id"]}))
    assert other["id"] in {o["id"] for o in revised["duplicates"]}

    roster = a.send("/team")
    assert roster["unassigned_open_orders"]==a.send("/orders?period=open&assignee=none")["total"]
    assert b.send("/team")["unassigned_open_orders"]==b.send("/orders?period=open&assignee=none")["total"]
    for person in roster["members"]:
        expected = sum(1 for o in sample_orders if not o["is_closed"] and o.get("assignee_id")==person["user_id"])
        assert person["open_orders"] == expected
    for group in roster["teams"]:
        names = {m["user_id"] for m in roster["members"] if m.get("team_id") == group["id"]}
        limited = a.send("/orders?period=open&team=" + group["id"])
        expected = {o["id"] for o in sample_orders if not o["is_closed"] and o.get("assignee_id") in names}
        assert {o["id"] for o in limited["items"]} == expected
        assert limited["total"] == len(expected)
        assert group["open_orders"] == len(expected)
    member_id = roster["members"][0]["user_id"]
    assert {o["id"] for o in a.send("/orders?period=open&assignee=" + member_id)["items"]} == {
        o["id"] for o in sample_orders if not o["is_closed"] and o.get("assignee_id") == member_id
    }

    # Roles are isolated, versioned and fail closed. Demo people are synthetic;
    # invite routes remain unavailable in the isolated demo.
    a.send("/team/roles", "POST", {"name":"Inválido","permissions":["settings:manage"],"expected_revision":0},error=422)
    a.send("/team/roles", "POST", {"name":"Administrador","permissions":[],"expected_revision":0},error=409)
    role=a.send("/team/roles","POST",{"name":"Receção de teste","permissions":["order:read","order:update","catalog:read","team:read"],"expected_revision":0})
    rid=role["id"]
    assert b.send("/team")["custom_roles"] == []
    b.send("/team/roles/"+rid,"PATCH",{"name":"Intrusão","permissions":[],"expected_revision":0},error=404)
    a.send("/team/roles","POST",{"name":"Outro","permissions":[],"expected_revision":0},error=409)
    a.send("/team/roles","POST",{"name":"rececao de teste","permissions":[],"expected_revision":1},error=409)
    person=a.send("/team/people","POST",{"name":"Pessoa fictícia","email":"pessoa@example.invalid","role":rid})
    pid=person["user_id"]
    roster=a.send("/team")
    row=next(m for m in roster["members"] if m["user_id"]==pid)
    assert row["role_key"]==rid and row["role_label"]=="Receção de teste" and row["role"]=="member"
    a.send("/team/roles/"+rid+"?expected_revision=1","DELETE",error=409)
    a.send("/team/people","POST",{"name":"Duplicada","email":"pessoa@example.invalid","role":rid},error=409)
    role=a.send("/team/roles/"+rid,"PATCH",{"name":"Consulta de teste","permissions":["order:read"],"expected_revision":1})
    assert role["permissions"]==["order:read"]
    a.send("/team/members/"+pid,"PATCH",{"name":"Pessoa revista","role":"member","expected_revision":0})
    a.send("/team/members/"+pid,"PATCH",{"name":"Edição obsoleta","expected_revision":0},error=409)
    a.send("/team/roles/"+rid+"?expected_revision=2","DELETE")
    a.send("/team/members/"+pid,"DELETE")
    assert not any(m["user_id"]==pid for m in a.send("/team")["members"])
    a.send("/team/members/"+me["user"]["user_id"],"DELETE",error=409)
    a.send("/team/members/"+me["user"]["user_id"],"PATCH",{"role":"member"},error=409)
    busy=next(m for m in a.send("/team")["members"] if m["role"]!="admin" and m.get("open_orders",0)>0)
    a.send("/team/members/"+busy["user_id"],"DELETE",error=409)
    assert any(m["user_id"]==busy["user_id"] for m in a.send("/team")["members"])

    due = a.send("/orders?period=unpaid_open")
    financial = a.send("/dashboard")["financial"]
    assert due["total"] == financial["open_balance_count"]
    assert sum(o["payment"]["outstanding_cents"] for o in due["items"]) == financial["open_balance"]
    assert all(not o["is_closed"] and o["payment"]["outstanding_cents"] > 0 for o in due["items"])
    customer = next(o["customer_id"] for o in due["items"] if o.get("customer_id"))
    by_client = a.send("/orders?period=unpaid_open&customer=" + customer)
    assert by_client["items"] and all(o["customer_id"] == customer for o in by_client["items"])
    csv = a.send("/export/orders.csv?period=unpaid_open")
    assert all(o["number"].encode() in csv for o in due["items"])
    assert all(o["number"].encode() not in csv for o in sample_orders if o["is_closed"])
    blocked_sample = next(o for o in sample_orders if o.get("blocked"))
    completed_sample = next(o for o in sample_orders if o["is_closed"])
    assert blocked_sample["decision"]["focus"]["code"] == "unblock"
    assert blocked_sample["decision"]["section_order"][0] == "context"
    assert completed_sample["decision"]["focus"] is None
    assert a.send("/orders/" + blocked_sample["id"])["order"]["decision"]["focus"]["section"] == "context"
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
    quote = a.send("/quotes?state=draft")["items"][0]
    assert a.send("/quotes?state=converted")["total"] == 0
    assert a.send("/quotes?state=xyz", error=422) is None
    quote_path = "/quotes/" + quote["id"]
    details = {"first_name":"Ivo", "last_name":"Exemplo", "phone":"912345678", "email":"ivo@example.com",
               "is_company":True,"company_name":"Oficina Exemplo"}
    a.send(quote_path, "PUT", {**quote, "expected_updated_at":quote["updated_at"], "customer_contact": {**details,"company_name":""}}, error=422)
    quote = a.send(quote_path, "PUT", {**quote, "expected_updated_at":quote["updated_at"], "customer_contact": details})
    assert quote["customer_contact"] == details
    quote = a.send(quote_path, "PUT", {**{k:v for k,v in quote.items() if k != "customer_contact"}, "expected_updated_at":quote["updated_at"]})
    assert quote["customer_contact"] == details
    for term in ("912-345-678", "IVO@example.COM"):
        qarg = urlencode({"q":term})
        assert quote["id"] in {row["id"] for row in a.send("/quotes?"+qarg)["items"]}
        assert quote["id"] not in {row["id"] for row in b.send("/quotes?"+qarg)["items"]}
    assert any(row["id"] == quote["id"] for row in a.send("/quotes?state=no_validity")["items"])
    assert not b.send("/quotes?state=no_validity&q=Oficina+Exemplo")["items"]
    expiry = "2000-01-01"
    a.send(quote_path, "PUT", {**quote,"expected_updated_at":quote["updated_at"],"valid_until":"2026-02-30"}, error=422)
    expired = a.send(quote_path, "PUT", {**quote,"expected_updated_at":quote["updated_at"],"valid_until":expiry})
    assert expired["validity_expired"] is True
    assert all(row["id"] != quote["id"] for row in a.send("/quotes?state=no_validity")["items"])
    assert a.send("/quotes?state=expired")["items"][0]["id"] == quote["id"]
    assert a.send("/quotes?state=expiring")["total"] == 1
    a.send(quote_path + "/convert", "POST", {"expected_updated_at":expired["updated_at"]}, error=409)
    from core import day
    tz = me["tenant"].get("timezone", "Europe/Lisbon")
    for offset in (0, 7, 8):
        expired = a.send(quote_path, "PUT", {**expired, "expected_updated_at":expired["updated_at"],
                        "valid_until":day(tz, offset)})
        upcoming = a.send("/quotes?state=expiring")
        assert any(row["id"] == quote["id"] for row in upcoming["items"]) == (offset <= 7)
        assert all(row["id"] != quote["id"] for row in b.send("/quotes?state=expiring")["items"])
    quote = a.send(quote_path, "PUT", {**expired,"expected_updated_at":expired["updated_at"],"valid_until":"2099-12-31"})
    assert quote["validity_expired"] is False
    assert a.send("/quotes?state=expired")["total"] == 0
    assert a.send(quote_path+"/pdf").startswith(b"%PDF")
    convert = quote_path + "/convert"
    action = {"expected_updated_at": quote["updated_at"]}
    order = a.send(convert, "POST", action)
    assert order["customer_contact"] == details and "valid_until" not in order
    for term in ("912-345-678", "IVO@example.COM"):
        qarg = urlencode({"q":term})
        assert order["id"] in {row["id"] for row in a.send("/orders?"+qarg)["items"]}
        assert order["id"] in {row["id"] for row in a.send("/search?"+qarg)["orders"]}
        assert order["number"].encode() in a.send("/export/orders.csv?"+qarg)
        assert order["id"] not in {row["id"] for row in b.send("/orders?"+qarg)["items"]}
        assert order["id"] not in {row["id"] for row in b.send("/search?"+qarg)["orders"]}
    schedule_path = "/orders/" + order["id"]
    draft = {**order, "due_date":"2098-12-24", "delivery_from":"10:00", "delivery_to":"12:30",
             "expected_updated_at":order["updated_at"]}
    a.send(schedule_path, "PUT", {**draft, "due_date":None}, error=422)
    a.send(schedule_path, "PUT", {**draft, "delivery_to":"09:00"}, error=422)
    a.send(schedule_path, "PUT", {**draft, "delivery_to":"24:00"}, error=422)
    order = a.send(schedule_path, "PUT", draft)
    assert (order["delivery_from"],order["delivery_to"]) == ("10:00","12:30")
    assert a.send("/orders?due_from=2098-12-24&due_to=2098-12-24")["items"][0]["delivery_from"] == "10:00"
    converted_detail = a.send(schedule_path)
    assert any("Janela horária" in e["text"] for e in converted_detail["events"])
    assert converted_detail["quote_origin"] == {"id":quote["id"],"number":quote["number"]}
    b.send(quote_path, error=404)
    assert a.send("/orders/" + sample_orders[0]["id"])["quote_origin"] is None

    assert a.send(convert, "POST", action)["id"] == order["id"]
    found = a.send("/quotes?state=converted&q=" + quote["number"])
    assert found["total"] == 1 and found["items"][0]["id"] == quote["id"]
    assert a.send("/quotes?state=draft&q=" + quote["number"])["total"] == 0
    assert b.send("/quotes?state=converted")["total"] == 0
    route = "/orders/" + order["id"]
    b.send(route, error=404)
    assert set(order["decision"]["dimensions"]) == {"operational", "logistics", "finance", "risk", "block"}
    first = order["items"][0]
    assert first["quantity_state"]["to_receive"] == first["qty"]
    position_route = route + "/storage-position"
    position = {"index": 0, "position": "  A2   /   prateleira 3  ", "expected_updated_at": order["updated_at"]}
    b.send(position_route, "POST", position, error=404)
    a.send(position_route, "POST", position, error=422)

    edit = {key: order.get(key) for key in ("title", "customer_id", "supplier_id", "status_id", "priority_id", "location_id")}
    edit.update(items=order["items"], delivery_completed=True)
    a.send(route, "PUT", edit, error=422)
    a.send(route + "/progress", "POST", {"index": 0, "received_qty": 0, "delivered_qty": 1,
          "expected_updated_at": order["updated_at"]}, error=422)
    a.send(route + "/progress", "POST", {"index": 0, "received_qty": first["qty"], "delivered_qty": 0,
          "expected_updated_at": order["updated_at"]})
    detail = a.send(route)
    assert detail["order"]["items"][0]["quantity_state"]["available_for_this_order"] == first["qty"]
    event = next(e for e in detail["events"] if e["kind"] == "progress")
    assert event["origin"] == "order_progress"
    assert event["changes"]["quantities"]["before"]["received_qty"] == 0
    assert event["changes"]["quantities"]["after"]["received_qty"] == first["qty"]
    a.send(position_route, "POST", position, error=409)
    position["expected_updated_at"] = detail["order"]["updated_at"]
    a.send(position_route, "POST", position)
    stored = a.send(route)
    assert stored["order"]["items"][0]["storage_position"] == "A2 / prateleira 3"
    assert stored["order"]["items"][0]["received_qty"] == first["qty"]
    assert any(e["origin"] == "order_storage_position" for e in stored["events"])
    a.send(position_route, "POST", {**position, "expected_updated_at": stored["order"]["updated_at"], "position": ""})
    cleared = a.send(route)
    assert not cleared["order"]["items"][0].get("storage_position")
    blocked_action = {"blocked":True,"reason":"Caixa rasgada","expected_updated_at":cleared["order"]["updated_at"],
                      "damage":{"index":0,"quantity":1}}
    b.send(route + "/block", "POST", blocked_action, error=404)
    a.send(route + "/block", "POST", {**blocked_action,"damage":{"index":0,"quantity":first["qty"]+1}}, error=422)
    a.send(route + "/block", "POST", blocked_action)
    a.send(route + "/block", "POST", blocked_action, error=409)
    damaged = a.send(route)
    assert damaged["order"]["blocked"] is True
    assert damaged["order"]["items"][0]["received_qty"] == first["qty"]
    assert any(e["origin"] == "order_received_damage" and e["changes"]["damaged_quantity"] == 1 for e in damaged["events"])
    a.send(route + "/block", "POST", {"blocked":False,"expected_updated_at":damaged["order"]["updated_at"]})
    order = a.send(route)["order"]
    a.send("/workspace", "PATCH", {"operational_rules": {"priority_weights": {"overdue": -1}}}, error=422)
    a.send("/workspace", "PATCH", {"operational_rules": {"priority_weights": {"overdue": 12}}})
    a.send("/workspace", "PATCH", {"operational_rules": {"risk_days": 4}})
    assert a.send("/me")["tenant"]["operational_rules"]["priority_weights"] == {"overdue": 12}
    assert a.send(route + "/pdf").startswith(b"%PDF")
    movement = {"amount_cents": 100, "kind": "payment", "method": "card",
                "expected_updated_at": order["updated_at"], "request_id": "test-payment-id-12345"}
    a.send(route + "/payments", "POST", {**movement,"purpose":"deposit","amount_cents":order["payment"]["outstanding_cents"]}, error=422)
    a.send(route + "/payments", "POST", {**movement,"purpose":"deposit","kind":"refund"}, error=422)
    a.send(route + "/payments", "POST", {**movement,"purpose":"deposit"})
    a.send(route + "/payments", "POST", {**movement,"purpose":"deposit"})
    a.send(route + "/payments", "POST", movement, error=409)
    paid_detail = a.send(route)
    assert paid_detail["payment_movements"][0]["purpose"] == "deposit"
    assert any("Sinal registado" in event["text"] for event in paid_detail["events"])
    a.send(route + "/payments", "POST", {**movement,"purpose":"deposit",
        "expected_updated_at":paid_detail["order"]["updated_at"],"request_id":"test-deposit-second-001"}, error=422)
    a.send(route + "/notes", "POST", {"text": "Demonstração de persistência"})
    assert b.send("/dashboard")["counts"]["total"] == 31
    # Fresh ASGI app, no cached database, same browser cookie and sealed copy.
    fresh = browser()
    fresh.cookies.update(a.browser.cookies)
    a.browser = fresh
    assert a.send("/dashboard")["counts"]["total"] == 32
    detail = a.send(route)
    assert len(detail["payment_movements"]) == 1
    assert any("persistência" in event["text"] for event in detail["events"])
    copy = a.send("/workspace/backup")["collections"]
    assert len(copy["orders"]) == 32
    assert len(copy["inventory"]) == 11
    person = {"name":"Marta Ribeiro", "email":"marta@example.com","phone":"931 234 987"}
    business = {"is_company": True, "company_name":"Oficina ABC", "first_name":"Rui","last_name":"Alves",
                "email":"geral@example.com","phone":"912345678","contacts":[person]}
    a.send("/customers", "POST", {**business,"company_name":""}, error=422)
    a.send("/customers", "POST", {**business,"is_company":False}, error=422)
    client = a.send("/customers", "POST", business)
    assert client["name"] == "Oficina ABC" and client["contacts"] == [person]
    assert a.send("/customers?q=Marta")["total"] == 1
    assert a.send("/customers?q=931234987")["total"] == 1
    assert b.send("/customers?q=Marta")["total"] == 0
    client_route = "/customers/" + client["id"]
    previous_client = a.send(client_route, "PUT", {"name":"Oficina ABC"})
    assert previous_client["contacts"] == [person]
    new_person = {**person, "name":"Contactos atualizados"}
    a.send(client_route, "PUT", {"contacts":[new_person],"expected_updated_at":previous_client["updated_at"]})
    a.send(client_route, "PUT", {"contacts":[],"expected_updated_at":previous_client["updated_at"]}, error=409)
    assert a.send("/customers?q=atualizados")["items"][0]["contacts"] == [new_person]
    supplier = a.send("/suppliers", "POST", {"name":"Distribuidor ABC","contact_person":"Receção",
                    "email":"geral@example.com","phone":"912345678","contacts":[person,{**person,"name":"Rita"}]})
    assert len(supplier["contacts"]) == 2 and supplier["contact_person"] == "Receção"
    supplier_route = "/suppliers/" + supplier["id"]
    assert a.send(supplier_route, "PUT", {"contacts":[],"expected_updated_at":supplier["updated_at"]})["contacts"] == []
    a.send(supplier_route, "PUT", {"contacts":[person],"expected_updated_at":supplier["updated_at"]}, error=409)
    assert a.send("/suppliers?q=Distribuidor")["items"][0]["contacts"] == []
    assert me["tenant"]["shared_inventory"] is True
    location = me["tenant"]["locations"][0]["id"]
    existing = [o for o in a.send("/orders")["items"] if not o["is_closed"] and o["location_id"] == location]
    item_orders = {}
    for entry in existing:
        for line in entry["items"]:
            if line["quantity_state"]["to_receive"] >= 1:
                item_orders.setdefault(line["product_id"], []).append((entry, line))
    def cancellable(entry):
        return not entry["payment"]["paid_cents"] and all(
            not any(line.get(k) for k in ("received_qty", "delivered_qty", "reserved_qty")) for line in entry["items"]
        )
    product, partners = next((pid, group) for pid, group in item_orders.items()
        if len({o["id"] for o,l in group}) >= 2 and any(cancellable(o) for o,l in group))
    order_a, line_a = next((o,l) for o,l in partners if cancellable(o))
    order_b, line_b = next((o,l) for o,l in partners if o["id"] != order_a["id"])
    stock = "/inventory/" + product
    query = "?location_id=" + location
    move = stock + "/movement"
    available = a.send(stock + query)["available"]
    if available > 1:
        a.send(move, "POST", {"kind": "adjust_out", "quantity": available-1,
              "location_id": location, "request_id": "test-out-abcdefghijkl"})
    first = {"kind": "reserve", "quantity": 1, "location_id": location, "order_id": order_a["id"],
             "line_id": line_a["line_id"], "request_id": "reserved-f0123456789"}
    a.send(move, "POST", {**first, "location_id": "other-location"}, error=404)
    b.send(stock + query, error=404)
    assert a.send(move, "POST", first)["available"] == 0
    assert a.send(move, "POST", first)["reserved"] == 1
    a.send(move, "POST", {**first, "quantity": .5}, error=409)
    second = {**first, "order_id": order_b["id"], "line_id": line_b["line_id"], "request_id": "reserved-f1123456789"}
    a.send(move, "POST", second, error=409)
    cancelled = next(s["id"] for s in me["tenant"]["statuses"] if s["name"] == "Cancelada")
    cancel_base = "/orders/" + order_a["id"]
    a.send(cancel_base + "/status", "POST", {"status_id": cancelled}, error=422)
    before_cancel = a.send(cancel_base)["order"]
    cancel = {"reason": "Pedido retirado pelo cliente", "expected_updated_at": before_cancel["updated_at"]}
    b.send(cancel_base + "/cancel", "POST", cancel, error=404)
    a.send(cancel_base + "/cancel", "POST", {**cancel, "reason": "   "}, error=422)
    a.send(cancel_base + "/cancel", "POST", {**cancel, "expected_updated_at": "old"}, error=409)
    assert a.send(cancel_base + "/cancel", "POST", cancel)["ok"]
    assert a.send(cancel_base + "/cancel", "POST", cancel)["ok"]
    info = a.send(cancel_base)
    assert info["order"]["is_closed"] is True
    assert info["order"]["number"] == before_cancel["number"]
    assert info["order"]["items"] == before_cancel["items"]
    assert info["order"]["payment"]["outstanding_cents"] == 0
    assert [event["reason"] for event in info["events"] if event["kind"] == "cancelled"] == [cancel["reason"]]
    assert order_a["id"] in {o["id"] for o in a.send("/orders?period=cancelled")["items"]}
    assert order_a["id"] not in {o["id"] for o in a.send("/orders?period=open")["items"]}
    a.send(cancel_base, "DELETE", error=409)
    a.send(cancel_base + "/status", "POST", {"status_id": me["tenant"]["statuses"][0]["id"]}, error=409)
    a.send(cancel_base + "/payments", "POST", {"kind":"payment","method":"cash","amount_cents":1,
        "request_id":"no-payment-after-cancel-0001","expected_updated_at":info["order"]["updated_at"]}, error=409)
    paid = next(o for o in sample_orders if not o["is_closed"] and o["payment"]["paid_cents"] > 0)
    a.send("/orders/" + paid["id"] + "/cancel", "POST",
           {"reason":"Com pagamento","expected_updated_at":paid["updated_at"]}, error=409)
    received = next(o for o in sample_orders if not o["is_closed"] and not o["payment"]["paid_cents"] and
                    any(line["received_qty"] for line in o["items"]))
    a.send("/orders/" + received["id"] + "/cancel", "POST",
           {"reason":"Com receção","expected_updated_at":received["updated_at"]}, error=409)
    assert a.send(stock + query)["available"] == 1
    assert a.send(move, "POST", second)["line_reserved"] == 1
    a.send(move, "POST", {**second, "kind": "release", "request_id": "released-f1123456789"})
    assert a.send(stock + query)["available"] == 1

    base_order = {"title":"Encomenda sintética para concluir", "status_id":me["tenant"]["statuses"][0]["id"],
                  "priority_id":me["tenant"]["priorities"][0]["id"], "delivery_required":False, "total":10, "customer_id":a.send("/customers")["items"][0]["id"]}
    a.send("/orders", "POST", {**base_order, "customer_id":None}, error=422)
    a.send("/orders", "POST", {**base_order, "items":[{"name":"Sem EAN","qty":1,"unit_price":1}]}, error=422)
    a.send("/orders", "POST", {**base_order, "items":[{"name":"EAN errado","ean13":"4006381333932","qty":1,"unit_price":1}]}, error=422)
    prepared = a.send("/orders", "POST", base_order)
    prepared_route = "/orders/" + prepared["id"]
    final = next(s["id"] for s in me["tenant"]["statuses"] if s["name"]=="Entregue")
    payload = {"status_id":final, "expected_updated_at":prepared["updated_at"]}
    assert a.send(prepared_route)["closure_statuses"] == []
    b.send(prepared_route + "/complete", "POST", payload, error=404)
    a.send(prepared_route + "/complete", "POST", payload, error=409)
    prepared = a.send(prepared_route, "PUT", {**base_order, "delivery_completed":True,
                                             "expected_updated_at":prepared["updated_at"]})
    payload["expected_updated_at"] = prepared["updated_at"]
    a.send(prepared_route + "/complete", "POST", payload, error=409)
    a.send(prepared_route + "/status", "POST", payload, error=409)
    a.send(prepared_route, "PUT", {**base_order, **payload, "delivery_completed": True}, error=409)
    a.send("/orders", "POST", {**base_order, "status_id": final, "delivery_completed": True}, error=409)
    assert not a.send(prepared_route)["order"]["is_closed"]
    a.send(prepared_route + "/payments", "POST", {"amount_cents":1000,"kind":"payment","method":"transfer",
           "expected_updated_at":prepared["updated_at"],"request_id":"test-close-payment-0001"})
    detail = a.send(prepared_route)
    assert final in [s["id"] for s in detail["closure_statuses"]]
    a.send(prepared_route + "/complete", "POST", payload, error=409)
    payload["expected_updated_at"] = detail["order"]["updated_at"]
    a.send(prepared_route + "/complete", "POST", {**payload,"status_id":cancelled}, error=422)
    result = a.send(prepared_route + "/complete", "POST", payload)
    assert result["is_closed"] and result["status_id"] == final and result["delivery_completed"]
    detail = a.send(prepared_route)
    assert not detail["closure_statuses"]
    assert detail["payment_movements"][0]["amount_cents"] == 1000
    assert any(event["origin"]=="order_completion" for event in detail["events"])

    # Export is scoped and contains exact, separate incoming/outgoing amounts.
    import csv
    from io import StringIO
    from routes_insights import _cell, export_payment_movements
    assert _cell("\t@referência") == "'\t@referência"
    assert _cell("  =referência") == "'  =referência"
    try:
        asyncio.run(export_payment_movements(order["id"], p=member))
        assert False, "member must not be able to export payments"
    except HTTPException as error:
        assert error.status_code == 403
    b.send(route + "/payments.csv", error=404)
    current = a.send(route)
    a.send(route + "/payments", "POST", {"amount_cents":39, "kind":"refund", "method":"card",
           "reference":"=referencia de teste", "expected_updated_at":current["order"]["updated_at"],
           "request_id":"test-export-refund-0001"})
    ledger = a.send(route + "/payments.csv").decode("utf-8-sig")
    records = list(csv.DictReader(StringIO(ledger),delimiter=";"))
    assert [row["Movimento"] for row in records] == ["Sinal","Reembolso"]
    assert [(row["Entrada (EUR)"],row["Saída (EUR)"]) for row in records] == [("1,00","0,00"),("0,00","0,39")]
    assert all(row["Encomenda"] == order["number"] for row in records)
    assert records[1]["Referência"].startswith("'=")

    # Compare aggregations against the filtered list count across synthetic
    # tenants, deleted/closed records, users and locations, beyond page size.
    async def verify_team_scope():
        from mongomock_motor import AsyncMongoMockClient
        from demo_store import store
        from routes_workspace import team
        db = AsyncMongoMockClient()["synthetic"]
        token = store.current.set(db)
        try:
            for tenant in ("A", "B"):
                for uid in ("u", "v"):
                    await db.users.insert_one({"tenant_id":tenant,"user_id":uid,"name":uid,"team_id":"g","role":"member"})
                await db.teams.insert_one({"tenant_id":tenant,"id":"g","name":"Equipa teste"})
                for location in ("Faro", "Outra"):
                    for uid in ("u", "v"):
                        for i in range(40):
                            await db.orders.insert_one({"tenant_id":tenant,"id":f"{tenant}-{location}-{uid}-{i}",
                                "assignee_id":uid,"location_id":location,"is_closed":i==0,"is_deleted":i==1})
                await db.orders.insert_one({"tenant_id":tenant,"id":"unknown"+tenant,"assignee_id":"departed","is_closed":False})
            for role in ("member", "admin"):
                for access in ("own_only", "view_all_edit_own", "edit_all"):
                    for locations in (None, ["Faro"], ["Outra"]):
                        for uid in ("u", "v"):
                            p = Principal(uid,"","Pessoa",role,None,{},{"id":"A","member_access":access},locations)
                            result = await team(p)
                            assert {person["user_id"] for person in result["members"]} == {"u","v"}
                            for person in result["members"]:
                                expected = await p.repo("orders").count(await order_query(p,period="open",assignee=person["user_id"]))
                                assert person["open_orders"] == expected
                            expected = await p.repo("orders").count(await order_query(p,period="open",team="g"))
                            assert result["teams"][0]["open_orders"] == expected
        finally:
            store.current.reset(token)
    asyncio.run(verify_team_scope())

    async def verify_role_obligations():
        from mongomock_motor import AsyncMongoMockClient
        from demo_store import store
        from routes_workspace import update_role, update_member, RoleIn, MemberIn
        db = AsyncMongoMockClient()["role_obligations"]
        token = store.current.set(db)
        try:
            profile = {"id":"custom","name":"Receção","permissions":["order:read","order:update","catalog:read","team:read"]}
            tenant = {"id":"A","roles_revision":0,"custom_roles":[profile],"locations":[{"id":"Faro"},{"id":"Outra"}]}
            await db.tenants.insert_one(tenant.copy())
            admin = Principal("admin","","Administrador","admin",None,{},tenant)
            await db.users.insert_many([{"tenant_id":"A","user_id":f"u{i}","name":f"A{i:04d}","role":"member","custom_role_id":"custom"} for i in range(500)])
            await db.users.insert_one({"tenant_id":"A","user_id":"late","name":"Z","role":"member","custom_role_id":"custom"})
            await db.users.insert_one({"tenant_id":"A","user_id":"manager","name":"Gestor","role":"manager","location_ids":["Faro"]})
            await db.orders.insert_many([
                {"tenant_id":"A","id":"late-order","assignee_id":"late","is_closed":False},
                {"tenant_id":"A","id":"manager-order","assignee_id":"manager","location_id":"Outra","is_closed":False},
                {"tenant_id":"B","id":"foreign-order","assignee_id":"late","is_closed":False},
            ])
            body=RoleIn(name="Receção",permissions=["order:read"],expected_revision=0)
            try:
                await update_role("custom",body,admin)
                assert False,"permission downgrade must consider people outside the first 500 rows"
            except HTTPException as error:
                assert error.status_code == 409
            try:
                await update_member("manager",MemberIn(role="member"),admin)
                assert False,"role downgrade must consider the retained location restriction"
            except HTTPException as error:
                assert error.status_code == 409
            assert (await db.users.find_one({"user_id":"manager"}))["role"]=="manager"
            await db.orders.update_one({"id":"late-order"},{"$set":{"is_closed":True}})
            assert (await update_role("custom",body,admin))["permissions"]==["order:read"]
            await update_member("manager",MemberIn(role="member",location_ids=["Faro","Outra"]),admin)
            assert (await db.users.find_one({"user_id":"manager"}))["role"]=="member"
        finally:
            store.current.reset(token)
    asyncio.run(verify_role_obligations())

    contact_order = next(o for o in sample_orders if o.get("customer_id") and not o["is_closed"])
    contact_route = "/orders/" + contact_order["id"] + "/notes"
    customer_route = "/customers/" + contact_order["customer_id"] + "/contact-attempts"
    assert a.send(customer_route) == {"items": [], "limited": False}
    a.send(contact_route, "POST", {"text":"Nota sem relação com contacto"})
    a.send(contact_route, "POST", {"text":"Tentativa de contacto com o cliente · Telefone · Sem resposta\nObservação reservada"})
    result = a.send(customer_route)
    assert len(result["items"]) == 1
    attempt = result["items"][0]
    assert attempt["channel"] == "Telefone" and attempt["number"] == contact_order["number"]
    assert attempt["order_id"] == contact_order["id"]
    assert "Observação reservada" not in str(attempt)
    assert attempt["result"] == "Sem resposta"
    a.send(contact_route, "POST", {"text":"Tentativa de contacto com o cliente · Email · A aguardar resposta\nNota privada"})
    a.send(contact_route, "POST", {"text":"Tentativa de contacto com o cliente · Presencial · Contacto efetuado"})
    a.send(contact_route, "POST", {"text":"Tentativa de contacto com o cliente · Telefone · Resultado estranho"})
    latest = a.send(customer_route)["items"]
    assert {e["result"] for e in latest} == {"Sem resposta","A aguardar resposta","Contacto efetuado"}
    assert "Nota privada" not in str(latest) and len(latest) == 3
    b.send(customer_route, error=404)
    from contact_attempts import attempt_channel
    assert attempt_channel("Tentativa de contacto com o cliente · SMS · Sem resposta\nExemplo") == "SMS"
    assert attempt_channel("Tentativa de contacto com o cliente · Fax · Sem resposta") is None



    # A full refund returns the balance to zero, not the movement history.
    # A new payment remains available but cannot be classified as the first deposit.
    current=a.send(route)["order"]
    assert current["payment"]["paid_cents"]>0 and not current["is_closed"]
    a.send(route+"/payments","POST",{"kind":"refund","amount_cents":current["payment"]["paid_cents"],
           "method":"card","request_id":"test-full-refund-0001","expected_updated_at":current["updated_at"]})
    zero=a.send(route)["order"]
    assert zero["payment"]["paid_cents"]==0 and zero["payment"]["outstanding_cents"]>1
    second={"kind":"payment","purpose":"deposit","amount_cents":1,"method":"card",
            "request_id":"test-post-refund-deposit","expected_updated_at":zero["updated_at"]}
    a.send(route+"/payments","POST",second,error=422)
    a.send(route+"/payments","POST",{**second,"purpose":"standard"})
    assert a.send(route)["order"]["payment"]["paid_cents"]==1


    # Increasing a fully received line makes it partial again. A future
    # completion must not inherit the obsolete date of the former quantity.
    extra = a.send("/orders", "POST", {**base_order, "title":"Receção alargada sintética",
                   "items":[{"name":"Artigo sintético","ean13":"4006381333931","qty":2,"unit_price":1,
                             "supplier_id":suppliers["items"][0]["id"]}]})
    extra_route = "/orders/" + extra["id"]
    def receive(order, quantity):
        a.send(extra_route + "/progress", "POST", {"index":0,"received_qty":quantity,
               "delivered_qty":0,"expected_updated_at":order["updated_at"]})
        return a.send(extra_route)["order"]
    empty_detail = a.send(extra_route)
    empty = a.send(extra_route + "/progress", "POST", {"index":0,"received_qty":0,"delivered_qty":0,
                   "expected_updated_at":extra["updated_at"]})
    assert empty == {"ok": True, "changed": False}
    assert a.send(extra_route) == empty_detail
    full = receive(extra, 2)
    original_stamp = full["items"][0]["received_at"]
    assert original_stamp and full["items"][0]["received_on"]
    unchanged = a.send(extra_route, "PUT", {**full,"notes":"Apenas observação",
                       "expected_updated_at":full["updated_at"]})
    assert unchanged["items"][0]["received_at"] == original_stamp
    expanded = a.send(extra_route, "PUT", {**unchanged,
                      "expected_updated_at":unchanged["updated_at"],
                      "items":[{**unchanged["items"][0],"qty":3}]})
    assert expanded["items"][0]["received_qty"] == 2
    assert expanded["items"][0]["received_at"] is None
    assert expanded["items"][0]["received_on"] is None
    completed = receive(expanded, 3)
    assert completed["items"][0]["received_qty"] == 3
    assert completed["items"][0]["received_at"] > original_stamp
    assert completed["items"][0]["received_on"]
    previous_detail = a.send(extra_route)
    no_change = a.send(extra_route + "/progress", "POST", {"index":0,"received_qty":3,"delivered_qty":0,
                       "expected_updated_at":completed["updated_at"]})
    assert no_change == {"ok": True, "changed": False}
    reaffirmed = a.send(extra_route)["order"]
    assert reaffirmed["updated_at"] == completed["updated_at"], "unchanged quantities must not reset inactivity"
    assert a.send(extra_route)["events"] == previous_detail["events"], "unchanged quantities must not generate a movement"
    a.send(extra_route + "/progress", "POST", {"index":0,"received_qty":3,"delivered_qty":0,
           "expected_updated_at":expanded["updated_at"]}, error=409)
    assert reaffirmed["items"][0]["received_at"] == completed["items"][0]["received_at"]
    assert reaffirmed["items"][0]["received_on"] == completed["items"][0]["received_on"]

    # A previous storage reference on a delivered line remains historical:
    # only clearing it is allowed, and this may not modify quantities.
    location = extra_route + "/storage-position"
    a.send(location,"POST",{"index":0,"position":"A1","expected_updated_at":reaffirmed["updated_at"]})
    located=a.send(extra_route)["order"]
    a.send(extra_route+"/progress","POST",{"index":0,"received_qty":3,"delivered_qty":3,"expected_updated_at":located["updated_at"]})
    delivered=a.send(extra_route)["order"]
    assert delivered["items"][0]["storage_position"]=="A1"
    a.send(location,"POST",{"index":0,"position":"B2","expected_updated_at":delivered["updated_at"]},error=422)
    a.send(location,"POST",{"index":0,"position":"","expected_updated_at":delivered["updated_at"]})
    result=a.send(extra_route)["order"]
    assert not result["items"][0].get("storage_position")
    assert result["items"][0]["received_qty"]==result["items"][0]["delivered_qty"]==3
    assert result["delivery_completed"] == delivered["delivery_completed"]

    # Criação em tabela: tudo ou nada, repetidos assinalados e pedido repetível.
    rows=[{"name":"Montagem","type":"service","unit":"hora","price":35},{"name":"Verniz","ean13":"4006381333931","price":9.5}]
    batch={"request_id":"lote-de-teste-0001","items":rows}
    a.send("/products/batch","POST",{**batch,"items":rows+[{"name":""}]},error=422)
    assert not a.send("/products?q=Montagem")["items"]
    assert a.send("/products/batch","POST",batch)=={"created":2,"duplicates":[]}
    assert a.send("/products/batch","POST",batch)["created"]==2
    assert a.send("/products?q=Verniz")["total"]==1, "a retry must not duplicate records"
    again=a.send("/products/batch","POST",{"request_id":"lote-de-teste-0002","items":[{"name":"Outro","ean13":"4006381333931"},{"name":"outro"}]})
    assert again["created"]==0 and [(d["index"],d["field"],d["line"]) for d in again["duplicates"]]==[(0,"EAN",None),(1,"designação",1)]
    assert a.send("/customers/batch","POST",{"request_id":"lote-de-teste-0003","items":[{"name":"Ana Sousa","first_name":"Ana","last_name":"Sousa","is_company":False,"tax_id":"PT 123 456 789"}]})["created"]==1
    same=a.send("/customers/batch","POST",{"request_id":"lote-de-teste-0004","items":[{"name":"A. Sousa","tax_id":"123456789"}]})
    assert same["duplicates"][0]["field"]=="NIF"
    # O mesmo EAN em dois artigos só quando a pessoa o escolhe; um artigo pode ter vários EAN.
    twin={"name":"Verniz mate","ean13":"4006381333931","share_ean":True,"codes":["5601234567892","4006381333931"]}
    assert a.send("/products/batch","POST",{"request_id":"lote-de-teste-0003","items":[twin]})=={"created":1,"duplicates":[]}
    found=a.send("/product-lookup?ean13=4006381333931")["matches"]
    assert {row["name"] for row in found}=={"Verniz","Verniz mate"}
    mate=next(row for row in found if row["name"]=="Verniz mate")
    assert mate["codes"]==["5601234567892"], "the main code is not repeated"
    varnish=next(row for row in found if row["name"]=="Verniz")
    a.send(f"/products/{varnish['id']}/codes","POST",{"code":"5601234567893"},error=422)
    for _ in range(2):
        assert a.send(f"/products/{varnish['id']}/codes","POST",{"code":"3571211524373"})["codes"]==["3571211524373"]
    assert [row["name"] for row in a.send("/product-lookup?ean13=3571211524373")["matches"]]==["Verniz"]
    assert a.send("/products?q=3571211524373")["total"]==1
    clash=a.send("/products/batch","POST",{"request_id":"lote-de-teste-0004","items":[{"name":"Novo","ean13":"3571211524373"}]})
    assert clash["duplicates"][0]["field"]=="EAN" and clash["duplicates"][0]["name"]=="Verniz"
    kept=a.send("/products/"+varnish["id"],"PUT",{"name":"Verniz brilhante","price":9.5,"check_duplicates":True})
    assert kept["codes"]==["3571211524373"] and "3571211524373" in str(a.send("/products?q=3571211524373")["items"])
    assert a.send("/products/"+varnish["id"],"PUT",{"name":"Verniz","price":9.5,"codes":[]})["codes"]==[]
    assert not a.send("/products?q=3571211524373")["items"]
    a.send("/products/"+mate["id"],"DELETE")
    service=a.send("/products?type=service")["items"]
    assert [row["name"] for row in service]==["Impressão personalizada em caixas","Montagem"]
    code=service[1]["ean13"]
    assert len(code)==13 and code.startswith("29"), "services also have an EAN"
    assert a.send("/product-lookup?ean13="+code)["matches"][0]["name"]=="Montagem"
    assert all(row["ean13"] for row in a.send("/products?limit=500")["items"])
    assert all(row.get("type")!="service" for row in a.send("/products?type=product")["items"])
    found=a.send("/search?q=Montagem")
    assert len(found["services"])==1 and not found["products"]
    edited=a.send("/products/"+service[1]["id"],"PUT",{"name":"Montagem","type":"product","unit":"hora","price":40})
    assert edited["type"]=="service", "the type is fixed on creation"
    # Um serviço numa encomenda não fica à espera de receção nem impede alterações.
    line={"name":"Montagem","product_id":service[1]["id"],"qty":2,"unit_price":40}
    base={"title":"Obra","customer_id":a.send("/customers")["items"][0]["id"],"customer_contact":{"first_name":"Ana","phone":"911000222"},"status_id":order_status(a),"priority_id":a.send("/me")["tenant"]["priorities"][0]["id"]}
    oid=a.send("/orders","POST",{**base,"items":[line]})["id"]
    order=a.send("/orders/"+oid)["order"]
    item=order["items"][0]
    assert item["ean13"]==code
    assert item["service"] and item["received_qty"]==2 and order["total"]==80
    assert not any(flag["kind"]=="dependency" for flag in order.get("attention",[]))
    a.send("/orders/"+oid,"PUT",{**base,"expected_updated_at":order["updated_at"],"items":[{**line,"line_id":item["line_id"],"qty":3}]})
    order=a.send("/orders/"+oid)["order"]
    assert order["items"][0]["received_qty"]==3
    a.send("/orders/"+oid+"/progress","POST",{"index":0,"received_qty":0,"delivered_qty":3,"expected_updated_at":order["updated_at"]})
    assert a.send("/orders/"+oid)["order"]["delivery_completed"]


def order_status(copy):
    return next(s["id"] for s in copy.send("/me")["tenant"]["statuses"] if not s["closed"])


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    with tempfile.TemporaryDirectory() as folder:
        root = Path(folder)
        (root / "index.html").write_text("<title>Cais</title>")
        run(root)
