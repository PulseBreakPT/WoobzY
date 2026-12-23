"""O mesmo percurso completo corre na demonstração e, com CAIS_TEST_MONGO_URL, num MongoDB com transações."""
from datetime import date, timedelta
from uuid import uuid4


def key():
    return "test-" + uuid4().hex


def later(days):
    return (date.today() + timedelta(days=days)).isoformat()


class World:
    def __init__(self, send):
        self.send = send
        self.ws = send("/me")
        tenant = self.ws["tenant"]
        self.tenant, self.me = tenant, self.ws["user"]["user_id"]
        self.place = tenant["locations"][0]["id"]
        self.open_status = next(s["id"] for s in tenant["statuses"] if not s["closed"])
        self.done_status = next(s["id"] for s in tenant["statuses"] if s["closed"] and "ancel" not in s["name"])
        self.priority = tenant["priorities"][1]["id"]
        self.customer = send("/customers", "POST", {"name": "Cliente do percurso", "phone": "911000222"})["id"]

    def order(self, items, **extra):
        body = {"title": "Percurso", "items": items, "status_id": self.open_status, "priority_id": self.priority,
                "location_id": self.place, "customer_id": self.customer, "request_id": key(), "due_date": later(20), "delivery_required": False, **extra}
        return self.send("/orders", "POST", body)

    def get(self, order_id):
        return self.send("/orders/" + order_id)

    def act(self, order_id, action, body, error=None):
        version = self.get(order_id)["order"]["updated_at"]
        return self.send(f"/orders/{order_id}/{action}", "POST", {"expected_updated_at": version, **body}, error=error)

    def receive(self, order_id, index, received, delivered=0, error=None):
        return self.act(order_id, "progress", {"index": index, "received_qty": received, "delivered_qty": delivered}, error)

    def stock(self, product_id):
        row = next(r for r in self.send("/stock?location_id=" + self.place)["items"] if r["id"] == product_id)
        assert row["on_hand"] >= row["reserved"] >= 0
        return row["on_hand"], row["reserved"], row["available"]

    def product(self, name, **extra):
        return self.send("/products", "POST", {"name": name, "price": 10, **extra})

    def line(self, product, qty, **extra):
        return {"product_id": product["id"], "name": product["name"], "sku": product["sku"], "supplier_id": product.get("supplier_id"),
                "qty": qty, "unit_price": product["price"], **extra}

    def pay(self, order_id, amount, error=None, **extra):
        return self.act(order_id, "payments", {"amount_cents": amount, "kind": "payment", "method": "card", "request_id": key(), **extra}, error)


def run(send):
    w = World(send)
    stock_and_orders(w)
    purchases(w)
    shipments(w)
    money_and_limits(w)
    changes(w)
    people(w)
    selling(w)
    after_sale(w)
    planning_ahead(w)
    getting_paid(w)
    knowing(w)
    return w


def stock_and_orders(w):
    p = w.product("Percurso stock")
    entry = {"location_id": w.place, "qty": 10, "request_id": key()}
    w.send(f"/stock/{p['id']}/entry", "POST", entry)
    w.send(f"/stock/{p['id']}/entry", "POST", entry)  # repetir não duplica
    assert w.stock(p["id"]) == (10, 0, 10)
    plan = w.send("/order-assistance/plan", "POST", {"items": [w.line(p, 14)], "location_id": w.place})
    assert (plan["lines"][0]["in_stock"], plan["lines"][0]["to_buy"], plan["unknown_lead"]) == (10, 4, True)
    order = w.order([w.line(p, 14)], use_stock=True)
    assert order["items"][0]["received_qty"] == 10 and w.stock(p["id"]) == (10, 10, 0)
    w.receive(order["id"], 0, 14)
    assert w.stock(p["id"]) == (14, 14, 0)
    w.receive(order["id"], 0, 14, 5)
    assert w.stock(p["id"]) == (9, 9, 0)
    w.receive(order["id"], 0, 14, 3)  # corrige uma entrega mal registada
    assert w.stock(p["id"]) == (11, 11, 0)
    line = w.get(order["id"])["order"]["items"][0]["line_id"]
    cut = {"lines": [{"line_id": line, "qty": 2}], "reason": "Já não precisa"}
    w.act(order["id"], "cancel-lines", cut, error=422)  # falta o destino
    w.act(order["id"], "cancel-lines", {**cut, "destination": "stock"})
    assert w.stock(p["id"]) == (11, 9, 2)
    w.act(order["id"], "cancel-lines", {**cut, "destination": "loss"})
    assert w.stock(p["id"]) == (9, 7, 2)
    w.act(order["id"], "cancel-lines", {**cut, "destination": "supplier"})
    detail = w.get(order["id"])["order"]
    assert detail["items"][0]["qty"] == 8 and detail["total"] == 80 and len(detail["cancelled_lines"]) == 3
    assert [x["lines"][0]["qty"] for x in w.get(order["id"])["shipments"]] == [5]  # o levantamento acompanha os cortes
    assert w.stock(p["id"])[1:] == (5, 2)
    # Contagem e transferência
    hand = w.stock(p["id"])[0]
    count = {"location_id": w.place, "request_id": key(), "lines": [{"product_id": p["id"], "counted": hand - 1, "expected": hand}]}
    w.send("/stock/count", "POST", count, error=422)
    count["lines"][0]["reason"] = "Partida"
    w.send("/stock/count", "POST", count)
    w.send("/stock/count", "POST", count)
    assert w.stock(p["id"])[0] == hand - 1
    w.send("/stock/count", "POST", {**count, "request_id": key()}, error=409)
    # Conjunto: mexe nos componentes
    kit = w.product("Percurso conjunto", components=[{"product_id": p["id"], "qty": 2}])
    w.send(f"/stock/{p['id']}/entry", "POST", {**entry, "request_id": key(), "qty": 9})
    before = w.stock(p["id"])
    bundle = w.order([w.line(kit, 3)], use_stock=True)
    assert bundle["items"][0]["received_qty"] == 3 and w.stock(p["id"]) == (before[0], before[1] + 6, before[2] - 6)
    w.act(bundle["id"], "cancel", {"reason": "Desistiu"}, error=409)
    w.act(bundle["id"], "cancel", {"reason": "Desistiu", "destination": "stock"})
    assert w.stock(p["id"]) == before


def purchases(w):
    closed = later(3)
    supplier = w.send("/suppliers", "POST", {"name": "Percurso fornecedor", "lead_days": 5, "min_order_cents": 50000,
                                              "closures": [{"from": closed, "to": later(9)}]})
    p = w.product("Percurso compra", supplier_id=supplier["id"], cost=4, min_stock=5, pack_size=6, purchase_unit="caixa",
                  sources=[{"supplier_id": supplier["id"], "cost": 4, "ref": "F-1", "min_qty": 8}])
    w.send(f"/stock/{p['id']}/entry", "POST", {"location_id": w.place, "qty": 1, "request_id": key()})
    late, soon = w.order([w.line(p, 4)], due_date=later(30)), w.order([w.line(p, 3)], due_date=later(12))
    assert late["items"][0]["supplier_due"] > later(9)  # as férias contam no prazo
    group = next(g for g in w.send("/purchases/needs")["items"] if g["supplier_id"] == supplier["id"])
    line = next(x for x in group["lines"] if x["product_id"] == p["id"])
    assert sum(a["qty"] for a in line["allocations"]) == 7 and line["for_stock"] > 0 and line["qty"] >= 8
    assert group["below_minimum_cents"] > 0
    body = {"supplier_id": supplier["id"], "location_id": w.place, "request_id": key(), "lines": [
        {"product_id": p["id"], "name": p["name"], "ref": "F-1", "qty": 9, "cost": 4,
         "allocations": [{k: a[k] for k in ("order_id", "line_id", "qty")} for a in line["allocations"]]}]}
    buy = w.send("/purchases", "POST", body)
    assert w.send("/purchases", "POST", body)["id"] == buy["id"]
    w.send("/purchases", "POST", {**body, "request_id": key()}, error=409)  # a mesma falta não se compra duas vezes
    path = "/purchases/" + buy["id"]
    receipt = {"request_id": key(), "lines": [{"id": buy["lines"][0]["id"], "qty": 5, "damaged": 1, "cost": 6}]}
    w.send(path + "/receive", "POST", {**receipt, "expected_updated_at": buy["updated_at"]}, error=409)
    moved = w.send(path + "/action", "POST", {"action": "send", "expected_on": later(15), "expected_updated_at": buy["updated_at"]})
    assert moved["late_orders"] == 1 and w.get(soon["id"])["order"]["items"][0]["supplier_due"] == later(15)
    got = w.send(path + "/receive", "POST", {**receipt, "expected_updated_at": moved["updated_at"]})
    assert got["state"] == "partial" and got["alerts"] and got["claims"][0]["kind"] == "damaged"
    assert w.get(soon["id"])["order"]["items"][0]["received_qty"] == 3  # prazo mais próximo primeiro
    assert w.get(late["id"])["order"]["items"][0]["received_qty"] == 2
    assert w.stock(p["id"]) == (6, 5, 1)
    again = w.send(path + "/receive", "POST", {**receipt, "expected_updated_at": moved["updated_at"]})
    assert again["lines"][0]["received"] == 5
    assert w.send(f"/products/{p['id']}/history")["items"][0]["after"] == 6
    solved = w.send(f"{path}/claims/{got['claims'][0]['id']}", "POST", {"outcome": "credit", "credit_cents": 400, "expected_updated_at": again["updated_at"]})
    done = w.send(path + "/receive", "POST", {"request_id": key(), "expected_updated_at": solved["updated_at"], "lines": [{"id": buy["lines"][0]["id"], "qty": 4}]})
    assert done["state"] == "received" and w.stock(p["id"]) == (10, 7, 3)
    w.send("/suppliers/" + supplier["id"], "DELETE", error=409)


def shipments(w):
    p = w.product("Percurso entrega")
    w.send("/workspace/business-rules", "PUT", {"zones": [{"name": "Lisboa", "match": ["1", "Lisboa"], "fee_cents": 500, "free_over_cents": 100000}], "max_attempts": 2})
    order = w.order([w.line(p, 5)], delivery_required=True, delivery_address="Rua A, 1000-100 Lisboa", customer_contact={"first_name": "Rita", "phone": "912345678"})
    oid = order["id"]
    assert w.act(oid, "shipping-fee", {})["amount_cents"] == 500
    assert w.get(oid)["order"]["total"] == 55
    line = order["items"][0]["line_id"]
    first = w.act(oid, "shipments", {"kind": "delivery", "date": later(1), "start": "10:00", "end": "11:00", "lines": [{"line_id": line, "qty": 2}], "assignee_id": w.me})
    second = w.act(oid, "shipments", {"kind": "delivery", "date": later(1), "start": "10:30", "end": "12:00", "assignee_id": w.me, "collect_cents": 3000})
    assert first["zone"] == "Lisboa" and second["warnings"] and second["lines"][0]["qty"] == 3 and second["number"].endswith("/2")
    w.act(oid, "shipments", {"kind": "delivery"}, error=409)

    def ship(s, path, body, error=None):
        return w.send(f"/shipments/{s['id']}/{path}", "POST", {"expected_updated_at": s["updated_at"], **body}, error=error)
    ship(first, "state", {"state": "out"}, error=409)  # ainda não chegou nada
    w.receive(oid, 0, 5)
    first = ship(first, "state", {"state": "out"})
    finish = {"name": "Rita", "signature": "1,2 3,4", "request_id": key(), "refused": [{"line_id": line, "qty": 1, "action": "loss"}]}
    ship(first, "done", finish)
    ship(first, "done", finish)
    item = w.get(oid)["order"]["items"][0]
    assert (item["qty"], item["delivered_qty"]) == (4, 1)
    second = ship(second, "fail", {"reason": "Ninguém em casa", "date": later(2)})
    assert len(second["attempts"]) == 1 and second["state"] == "scheduled"
    second = ship(second, "fail", {"reason": "Ninguém em casa"})
    assert second["needs_decision"] and second["state"] == "failed"
    second = ship(second, "state", {"state": "scheduled"})
    result = ship(second, "done", {"name": "Rita", "request_id": key(), "paid_cents": 4500, "method": "cash"})
    assert result["completed"] and result["outstanding_cents"] == 0
    detail = w.get(oid)
    assert detail["closure_statuses"] and detail["order"]["total"] == 45 and detail["order"]["payment"]["paid_cents"] == 4500
    assert w.send("/messages?state=&order_id=" + oid)["items"]
    # Levantamento
    pick = w.order([w.line(p, 2)], customer_contact={"first_name": "Mia", "phone": "919999888"})
    w.receive(pick["id"], 0, 2)
    ready = w.get(pick["id"])["shipments"][0]
    assert ready["state"] == "ready" and len(ready["code"]) == 6 and ready["hold_until"]
    found = w.send("/counter?q=" + ready["code"])["items"]
    assert [x["id"] for x in found] == [ready["id"]] and found[0]["outstanding_cents"] == 2000
    assert ready["id"] in {x["id"] for x in w.send("/counter?q=919999888")["items"]} and ready["id"] in {x["id"] for x in w.send("/counter?q=mia")["items"]}
    assert b"<svg" in w.send(f"/shipments/{ready['id']}/qr")
    ready = ship(ready, "extend", {"days": 3})
    ship(ready, "done", {"name": "Mia", "request_id": key(), "code": "000000"}, error=422)
    ship(ready, "done", {"name": "Mia", "request_id": key()}, error=409)  # falta pagar
    ship(ready, "done", {"name": "Mia", "request_id": key(), "paid_cents": 2000, "code": ready["code"]})
    assert w.get(pick["id"])["order"]["delivery_completed"]
    # Mudar de levantamento para entrega
    turn = w.order([w.line(p, 1)])
    w.act(turn["id"], "modality", {"delivery": True}, error=422)
    w.act(turn["id"], "modality", {"delivery": True, "address": "Rua B, Porto"})
    assert w.get(turn["id"])["order"]["delivery_required"]
    assert {"ready", "forgotten", "failed", "undated"} <= set(w.send("/shipments?day=" + later(1))["counts"])


def money_and_limits(w):
    p = w.product("Percurso valores", cost=5, vat_rate=6)
    customer = w.send("/customers", "POST", {"name": "Percurso cliente", "phone": "911000333", "discount_pct": 10, "deposit_pct": 50, "payment_terms_days": 30, "credit_limit_cents": 100000,
        "addresses": [{"label": "Loja", "address": "Rua C 1"}, {"label": "Casa", "address": "Rua D 2", "primary": True, "instructions": "2.º esq."}]})
    assert customer["address"] == "Rua D 2"
    order = w.order([w.line(p, 10, discount_pct=10)], customer_id=customer["id"])
    oid = order["id"]
    assert order["total"] == 81 and order["vat"]["rows"][0]["rate"] == 6 and order["deposit_missing_cents"] == 4050
    assert order["vat"]["net_cents"] + order["vat"]["vat_cents"] == 8100
    w.receive(oid, 0, 10)
    w.receive(oid, 0, 10, 10, error=409)  # sem sinal não sai
    w.pay(oid, 8100)
    w.receive(oid, 0, 10, 10)
    line = w.get(oid)["order"]["items"][0]["line_id"]
    back = {"lines": [{"line_id": line, "qty": 2}], "reason": "Não serve", "destination": "stock", "request_id": key()}
    w.act(oid, "returns", {**back, "settlement": "none"}, error=409)
    result = w.act(oid, "returns", {**back, "settlement": "credit"})
    assert result["refund_cents"] == 1620
    w.act(oid, "returns", {**back, "settlement": "credit"})
    summary = w.send(f"/customers/{customer['id']}/summary")
    assert summary["finance"]["credit_cents"] == 1620 and summary["returned_qty"] == 2 and summary["finance"]["outstanding_cents"] == 0
    assert w.stock(p["id"]) == (2, 0, 2)
    w.act(oid, "returns", {**back, "request_id": key(), "lines": [{"line_id": line, "qty": 9}], "settlement": "credit"}, error=422)
    trade = w.act(oid, "returns", {**back, "request_id": key(), "lines": [{"line_id": line, "qty": 1}], "settlement": "exchange", "exchange_items": [w.line(p, 1)]})
    new = w.get(trade["exchange"]["id"])
    assert new["order"]["payment"]["paid_cents"] == 810 and new["relations"][0]["id"] == oid
    # O crédito paga outra encomenda
    second = w.order([w.line(p, 1)], customer_id=customer["id"])
    w.act(second["id"], "payments", {"amount_cents": 900, "kind": "payment", "method": "credit", "request_id": key()})
    assert w.send(f"/customers/{customer['id']}/summary")["finance"]["credit_cents"] == 720
    w.act(second["id"], "cancel", {"reason": "Desistiu", "settlement": "credit"})
    assert w.send(f"/customers/{customer['id']}/summary")["finance"]["credit_cents"] == 1620
    # Fechar e reabrir com motivo
    state = w.get(oid)
    w.act(oid, "tasks", {"title": "Rever fatura", "required": True})
    w.act(oid, "complete", {"status_id": w.done_status}, error=409)
    task = w.get(oid)["tasks"][0]
    w.send("/tasks/" + task["id"], "POST", {"done": True})
    w.act(oid, "complete", {"status_id": w.done_status})
    w.act(oid, "reopen", {"reason": "Falta um documento"})
    assert not w.get(oid)["order"]["is_closed"] and state["order"]["number"]


def changes(w):
    p = w.product("Percurso alterações")
    customer = w.send("/customers", "POST", {"name": "Percurso junto", "phone": "933111222"})
    order = w.order([w.line(p, 4), {"name": "Avulso", "ean13": "4006381333931", "qty": 2, "unit_price": 3}], customer_id=customer["id"])
    oid = order["id"]
    w.act(oid, "confirm", {"channel": "phone"})
    current = w.get(oid)["order"]
    assert current["confirmation"] and current["changed_since_confirmation"] == []
    w.pay(oid, 4600)
    split = w.act(oid, "split", {"lines": [{"line_id": order["items"][0]["line_id"], "qty": 3}]})
    left, right = w.get(oid)["order"], w.get(split["id"])["order"]
    assert (left["total"], right["total"]) == (16, 30) and left["payment"]["paid_cents"] == 1600 and right["payment"]["paid_cents"] == 3000
    assert left["changed_since_confirmation"]
    extra = w.order([w.line(p, 2)], customer_id=customer["id"], due_date=later(4))
    w.act(oid, "merge", {"source_id": split["id"]}, error=409)
    w.act(oid, "merge", {"source_id": extra["id"]})
    joined = w.get(oid)["order"]
    assert joined["total"] == 36 and joined["due_date"] == later(4) and w.get(extra["id"])["order"]["is_closed"]
    w.send("/customers", "POST", {"name": "Outro", "phone": "933111222", "check_duplicates": True}, error=409)
    twin = w.send("/customers", "POST", {"name": "Outro", "phone": "933111222", "email": "outro@exemplo.pt"})
    w.send(f"/customers/{customer['id']}/merge", "POST", {"source_id": twin["id"]})
    assert w.send("/customers/" + customer["id"] + "/summary")["orders"] >= 2
    assert twin["id"] not in {c["id"] for c in w.send("/customers")["items"]}
    # Descontinuar com substituto
    new = w.product("Percurso novo")
    fresh = next(x for x in w.send("/products?q=Percurso+altera")["items"] if x["id"] == p["id"])
    w.send("/products/" + p["id"], "PUT", {**fresh, "discontinued": True, "replacement_id": new["id"], "expected_updated_at": fresh["updated_at"]})
    w.send("/products/" + p["id"], "PUT", {**fresh, "expected_updated_at": fresh["updated_at"]}, error=409)
    w.send("/orders", "POST", {"title": "x", "items": [w.line(p, 1)], "status_id": w.open_status, "priority_id": w.priority, "location_id": w.place}, error=422)
    lot = w.product("Percurso lote", track_lots=True)
    route = f"/stock/{lot['id']}/entry"
    w.send(route, "POST", {"location_id": w.place, "qty": 2, "request_id": key()}, error=422)
    w.send(route, "POST", {"location_id": w.place, "qty": 2, "lot": "B", "expiry": later(90), "request_id": key()})
    w.send(route, "POST", {"location_id": w.place, "qty": 2, "lot": "A", "expiry": later(10), "request_id": key()})
    out = w.order([w.line(lot, 3)], use_stock=True)
    w.receive(out["id"], 0, 3, 3)
    lots = next(r for r in w.send("/stock?location_id=" + w.place)["items"] if r["id"] == lot["id"])["lots"]
    assert [(x["lot"], x["quantity"]) for x in lots] == [("B", 1)]


def people(w):
    team = w.send("/team")["members"]
    other = next(m for m in team if m["role"] == "manager" and m["user_id"] != w.me)
    third = next(m for m in team if m["user_id"] not in (w.me, other["user_id"]))
    path = f"/team/members/{third['user_id']}/availability"
    w.send(path, "PUT", {"absences": [{"start": later(0), "end": later(5), "substitute_id": third["user_id"]}]}, error=422)
    moved = w.send(path, "PUT", {"absences": [{"start": later(0), "end": later(5), "substitute_id": other["user_id"]}], "workdays": [0, 1, 2, 3, 4], "move_open": True})
    assert moved["moved"] >= 0
    made = w.order([{"name": "Tarefa", "ean13": "4006381333931", "qty": 1, "unit_price": 1}], assignee_id=third["user_id"])
    assert made["assignee_id"] == other["user_id"]
    w.send(f"/team/members/{other['user_id']}/handover", "POST", {"to_id": third["user_id"]}, error=409)
    w.send(f"/team/members/{other['user_id']}/handover", "POST", {"to_id": w.me})
    assert w.get(made["id"])["order"]["assignee_id"] == w.me
    rows = w.send("/team/metrics")["items"]
    assert next(r for r in rows if r["user_id"] == third["user_id"])["absent"]
    w.send("/handovers", "POST", {"to_id": other["user_id"], "note": "Falta ligar ao cliente", "order_ids": [made["id"]]})
    assert w.send("/handovers")["items"][0]["orders"][0]["id"] == made["id"]
    assert w.send("/operations/alerts")["items"]


def selling(w):
    def credit():
        return w.send(f"/client-area/customer/{w.customer}")["credit_cents"]
    s = w.product("Percurso balcão", price_tiers=[{"min_qty": 5, "price": 8}], promotions=[{"name": "Dia", "price": 9, "from": later(-1), "to": later(1)}], related=[], warranty_months=12)
    w.send(f"/stock/{s['id']}/entry", "POST", {"location_id": w.place, "qty": 6, "request_id": key()})
    w.send("/workspace/business-rules", "PUT", {"loyalty": True, "points_per_euro": 10, "point_value_cents": 1, "points_minimum": 100})
    sale = {"lines": [{"product_id": s["id"], "qty": 2}], "customer_id": w.customer, "location_id": w.place, "method": "mbway", "expected_total_cents": 2000, "request_id": key()}
    w.send("/sales", "POST", sale, error=409)  # o servidor cobra a promoção, não o preço de tabela
    sale["expected_total_cents"] = 1800
    done = w.send("/sales", "POST", sale)
    assert w.send("/sales", "POST", sale)["id"] == done["id"]  # repetir não vende duas vezes
    assert done["is_closed"] and done["payment"]["outstanding_cents"] == 0 and w.stock(s["id"]) == (4, 0, 4)
    many = {**sale, "lines": [{"product_id": s["id"], "qty": 5}], "expected_total_cents": 4000, "request_id": key(), "method": "cash"}
    w.send("/sales", "POST", many, error=409)  # só há 4
    assert w.stock(s["id"]) == (4, 0, 4)
    w.send("/sales", "POST", {**many, "sell_without_stock": True})
    assert w.stock(s["id"]) == (0, 0, 0)
    points = next(x for x in w.send("/loyalty")["items"] if x["id"] == w.customer)["points"]
    assert points == 180 + 400
    w.send(f"/customers/{w.customer}/redeem", "POST", {"points": 50, "expected_points": points}, error=422)
    before = credit()
    w.send(f"/customers/{w.customer}/redeem", "POST", {"points": 300, "expected_points": points})
    w.send(f"/customers/{w.customer}/redeem", "POST", {"points": 100, "expected_points": points}, error=409)
    assert credit() == before + 300
    other = w.product("Percurso acompanha", related=[s["id"]])
    assert w.send("/sales/related?ids=" + other["id"])["items"][0]["id"] == s["id"]
    w.sold, w.sold_product = done, s


def after_sale(w):
    area = f"/client-area/customer/{w.customer}"
    view = w.send(area)
    card = next(o for o in view["orders"] if o["id"] == w.sold["id"])
    assert card["can_review"] and "cost" not in str(view)
    w.send(area, "POST", {"action": "review", "ref_id": w.sold["id"], "score": 1, "comment": "Mau"})
    w.send(area, "POST", {"action": "review", "ref_id": w.sold["id"], "score": 5}, error=409)
    assert w.send("/reviews")["items"][0]["handled"] is False
    w.send(f"/orders/{w.sold['id']}/review/handled", "POST", {})
    again = w.send(area, "POST", {"action": "repeat", "ref_id": w.sold["id"], "request_id": key()})
    assert again["total_cents"] == 1800 and not w.get(again["order_id"])["order"]["is_closed"]
    assert w.send(area + "/pdf/" + w.sold["id"]).startswith(b"%PDF")
    quote = w.send("/quotes", "POST", {"title": "Proposta", "customer_id": w.customer, "status_id": w.open_status, "priority_id": w.priority, "items": [w.line(w.sold_product, 1)], "valid_until": later(5)})
    path = f"/client-area/quote/{quote['id']}"
    w.send(path, "POST", {"action": "accept", "ref_id": quote["id"], "version": quote["updated_at"]}, error=422)
    accepted = w.send(path, "POST", {"action": "accept", "ref_id": quote["id"], "version": quote["updated_at"], "name": "Rui"})
    assert w.send(path)["order_number"] == accepted["number"]
    cover = w.send(f"/orders/{w.sold['id']}/warranty")["items"][0]
    assert cover["valid"] and cover["months"] == 12
    case = w.send("/cases", "POST", {"kind": "warranty", "order_id": w.sold["id"], "line_id": cover["line_id"], "qty": 1, "cause": "defeito", "description": "Partiu"})
    w.send("/cases", "POST", {"kind": "warranty", "order_id": again["order_id"], "line_id": w.get(again["order_id"])["order"]["items"][0]["line_id"], "cause": "defeito", "description": "x"}, error=409)
    w.send("/cases/" + case["id"], "POST", {"result": "replace", "expected_updated_at": case["updated_at"]}, error=422)
    w.send("/cases/" + case["id"], "POST", {"result": "replace", "note": "Trocado", "cost_cents": 500, "expected_updated_at": case["updated_at"]})
    assert w.send("/cases?state=closed")["cost_cents"] == 500
    assert w.send("/customers-cooling")["items"]


def planning_ahead(w):
    row = w.send("/planning/runout?location_id=" + w.place)["items"][0]
    assert row["days_left"] >= 0 and row["runs_out_on"]
    offer = w.send("/planning/replenish?location_id=" + w.place)["items"][0]
    line = offer["lines"][0]
    body = {"supplier_id": offer["supplier_id"], "location_id": w.place, "lines": [{"product_id": line["product_id"], "qty": line["qty"]}], "request_id": key()}
    made = w.send("/planning/replenish", "POST", body)
    assert made["state"] == "sent" and w.send("/planning/replenish", "POST", body)["id"] == made["id"]
    left = [x["product_id"] for g in w.send("/planning/replenish?location_id=" + w.place)["items"] for x in g["lines"]]
    assert line["product_id"] not in left  # o que vem a caminho já não se propõe
    w.send("/planning/replenish/run", "POST", {}, error=409)
    w.send("/workspace/business-rules", "PUT", {"auto_replenish": True})
    first = w.send("/planning/replenish/run", "POST", {})["created"]
    assert w.send("/planning/replenish/run", "POST", {})["created"] == 0 and len(w.send("/planning/replenish")["drafts"]) == first
    table = w.send("/planning/suppliers")
    product = table["products"][0]
    best = next(o for o in product["options"] if o["supplier_id"] == product["best_id"])
    w.send(f"/products/{product['id']}/supplier", "POST", {"supplier_id": best["supplier_id"]})
    now = next(x for x in w.send("/products?q=" + product["name"][:12].split()[0])["items"] if x["id"] == product["id"])
    assert now["supplier_id"] == best["supplier_id"] and now["cost"] == best["cost"]
    idle = w.send("/planning/idle?days=60")
    assert idle["items"] and idle["tied_cents"] == sum(r["tied_cents"] for r in idle["items"])


def getting_paid(w):
    accounts = w.send("/accounts")
    late = next(r for r in accounts["items"] if r["overdue_cents"])
    assert accounts["outstanding_cents"] == sum(b["cents"] for b in accounts["buckets"])
    sent = w.send(f"/accounts/{late['id']}/remind", "POST", {})
    assert late["name"] and sent["text"]
    assert not next(r for r in w.send("/accounts")["items"] if r["id"] == late["id"])["reminder_due"]
    body = {"amount_cents": late["orders"][0]["outstanding_cents"] + 1, "method": "transfer", "request_id": key()}
    w.send(f"/accounts/{late['id']}/receive", "POST", {**body, "amount_cents": late["outstanding_cents"] + 1}, error=422)
    paid = w.send(f"/accounts/{late['id']}/receive", "POST", body)["orders"]
    assert [x["settled"] for x in paid] == [True, False] and paid[1]["amount_cents"] == 1
    w.send(f"/accounts/{late['id']}/receive", "POST", body)
    assert next(r for r in w.send("/accounts")["items"] if r["id"] == late["id"])["outstanding_cents"] == late["outstanding_cents"] - body["amount_cents"]
    order = w.order([w.line(w.sold_product, 3)])
    owed = order["payment"]["outstanding_cents"]
    path = f"/orders/{order['id']}/payment-requests"
    w.send(path, "POST", {"method": "multibanco", "amount_cents": owed, "entity": "123", "reference": "1"}, error=422)
    ask = w.send(path, "POST", {"method": "multibanco", "amount_cents": owed, "entity": "12345", "reference": "123 456 789"})
    w.send(path, "POST", {"method": "mbway", "amount_cents": 1, "phone": "912345678"}, error=422)
    w.send("/payment-requests/" + ask["id"], "POST", {"state": "paid"})
    w.send("/payment-requests/" + ask["id"], "POST", {"state": "paid"}, error=409)
    assert w.get(order["id"])["order"]["payment"]["outstanding_cents"] == 0
    assert any(o["id"] == order["id"] for o in w.send("/billing")["waiting"])
    w.send(f"/orders/{order['id']}/invoice", "POST", {"number": "FT 2026/1", "date": later(0)})
    w.send(f"/orders/{w.sold['id']}/invoice", "POST", {"number": "FT 2026/1", "date": later(0)}, error=409)
    assert order["number"].encode() not in w.send("/billing.csv")
    ids = []
    for address in ("Rua A, 8000-100 Faro", "Rua B, 1000-100 Lisboa", "Rua C, 8100-200 Loulé"):
        one = w.order([w.line(w.sold_product, 1)], delivery_required=True, delivery_address=address)
        ids.append(w.act(one["id"], "shipments", {"kind": "delivery", "date": later(0), "request_id": key()})["id"])
    route = w.send("/shipments/route", "POST", {"ids": ids})
    assert route["ids"].index(ids[1]) != 1  # Lisboa não fica entre Faro e Loulé


def knowing(w):
    assert w.send("/analysis/compare?period=30")["now"]["orders"] > 0
    assert w.send("/analysis/compare?period=custom&start=2026-02-30&end=2026-03-01", error=422) is None
    from urllib.parse import quote
    ask = lambda q: w.send("/ask?q=" + quote(q))  # noqa: E731
    for question in ask("encomendas")["examples"]:
        assert ask(question)["understood"], question
    assert not ask("qual é o sentido da vida")["understood"]
    assert ask("Quanto comprou a Padaria Flor do Trigo?")["read"][1].startswith("Padaria")
    assert ask("encomendas acima de 1.000,50 euros")["read"][-1].count("000,50") == 1
    rule = {"name": "Teste", "trigger": "created", "min_total_cents": 100, "actions": [{"kind": "task", "text": "Ver {numero}", "days": 1}]}
    w.send("/automations", "POST", {**rule, "trigger": "status"}, error=422)
    made = w.send("/automations", "POST", rule)
    order = w.order([w.line(w.sold_product, 1)])
    assert any(t["title"] == "Ver " + order["number"] for t in w.get(order["id"])["tasks"])
    w.send("/automations/" + made["id"], "DELETE")
