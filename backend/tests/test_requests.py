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


def test_a_customer_price_never_raises_what_is_paid():
    groups = [{"id": "g", "name": "Revenda", "discount_pct": 10, "prices": [{"product_id": "b", "price": 20}]}]
    deal = deal_for({"price_group": "g"}, groups)
    assert price_for({"id": "a", "price": 10}, 1, "2026-12-23", deal)["price"] == 9
    assert price_for({"id": "b", "price": 10}, 1, "2026-12-23", deal)["price"] <= 10
