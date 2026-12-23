import os

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:1")
os.environ.setdefault("DB_NAME", "cais_test_requests")

from intake import read_text  # noqa: E402
from pricing import deal_for, price_for  # noqa: E402

CATALOG = [{"id": "fita", "name": "Fita adesiva castanha 48 mm", "sku": "EMB-FT48", "ean13": ""}, {"id": "caixa", "name": "Caixa de cartão 40 × 30 × 20 cm", "sku": "EMB-4030", "ean13": ""}]


def test_a_message_becomes_lines():
    found = read_text("Bom dia! Queria 12 fitas adesivas castanhas e 40 caixas de cartão até sexta-feira. Obrigada", CATALOG, "2026-12-23")
    got = {line["options"][0]["id"]: line["qty"] for line in found["lines"] if line["options"]}
    assert got == {"fita": 12, "caixa": 40}
    assert found["due_date"] == "2026-12-25"



def test_a_shared_code_asks_which_article():
    twins = [{"id": "a", "name": "Broca 6", "ean13": "4006381333931"}, {"id": "b", "name": "Broca 6 novo lote", "ean13": "5601234567892", "codes": ["4006381333931"]}]
    line = read_text("4006381333931 3 unidades", twins, "2026-12-23")["lines"][0]
    assert [o["id"] for o in line["options"]] == ["a", "b"] and not line["sure"]
    line = read_text("5601234567892 3 unidades", twins, "2026-12-23")["lines"][0]
    assert [o["id"] for o in line["options"]] == ["b"] and line["sure"]


def test_a_customer_price_never_raises_what_is_paid():
    groups = [{"id": "g", "name": "Revenda", "discount_pct": 10, "prices": [{"product_id": "b", "price": 20}]}]
    deal = deal_for({"price_group": "g"}, groups)
    assert price_for({"id": "a", "price": 10}, 1, "2026-12-23", deal)["price"] == 9
    assert price_for({"id": "b", "price": 10}, 1, "2026-12-23", deal)["price"] <= 10


def test_open_orders_are_counted_only_within_what_the_person_sees(monkeypatch):
    import asyncio
    import routes_catalog
    seen = {}

    class Orders:
        async def find(self, query, projection=None, limit=0):
            seen["query"] = query
            return [{"customer_id": "a", "due_date": "2026-12-01"}, {"customer_id": "a", "due_date": None},
                    {"customer_id": "a", "due_date": "2026-12-01", "delivery_completed": True}]

    class Person:
        def order_scope(self): return {"assignee_id": "eu"}
        def repo(self, name): return Orders()
    monkeypatch.setattr(routes_catalog, "today", lambda p: "2026-12-23")
    customers = [{"id": "a"}, {"id": "b"}]
    asyncio.run(routes_catalog.add_open_orders(Person(), customers))
    assert [(c["open_orders"], c["late_orders"]) for c in customers] == [(3, 1), (0, 0)]
    assert {"assignee_id": "eu"} in seen["query"]["$and"]
