import os

os.environ.setdefault("MONGO_URL", "mongodb://127.0.0.1:1")
os.environ.setdefault("DB_NAME", "cais_test_planning")

from planning import aging, best_route, cooling, daily_use, dunning_stage, points_earned, replenish, runout, supplier_score  # noqa: E402
from pricing import price_for  # noqa: E402
from routes_analysis import amount_of, spans, when_of  # noqa: E402


def test_price_picks_the_lowest_that_applies():
    product = {"price": 10, "price_tiers": [{"min_qty": 5, "price": 8}], "promotions": [{"name": "Natal", "price": 9, "from": "2026-12-01", "to": "2026-12-24"}]}
    assert price_for(product, 1, "2026-12-24")["label"] == "Natal"
    assert price_for(product, 1, "2026-12-25")["price"] == 10
    assert price_for(product, 5, "2026-12-24")["reason"] == "tier"
    assert price_for({"price": 5, "promotions": [{"price": 6}]}, 1, "2026-01-01")["price"] == 5


def test_stock_plan():
    use = daily_use([("a", 60, "2026-12-01"), ("a", 60, "2026-01-01")], "2026-12-20", 60)
    assert use["a"] == 3  # conta desde a primeira venda da janela
    assert runout(10, 1, "2026-12-20") == {"days_left": 10, "runs_out_on": "2026-12-30"}
    assert replenish({}, 100, 0, 1, 5)["qty"] == 0
    assert replenish({}, 2, 0, 1, 5)["qty"] >= 30
    assert replenish({}, 2, 100, 1, 5)["qty"] == 0


def test_customers_and_money():
    assert cooling(["2026-10-01", "2026-10-11", "2026-10-21"], "2026-12-20")["quiet_days"] == 60
    assert cooling(["2026-12-01", "2026-12-10", "2026-12-19"], "2026-12-20") is None
    order = {"id": "x", "number": "E1", "total": 10, "delivered_at": "2026-11-01", "created_at": "2026-10-20"}
    account = aging([order], 30, "2026-12-20")
    assert account["overdue_cents"] == 1000 and account["days_late"] == 19
    assert [dunning_stage(x) for x in (0, 1, 15, 45)] == [0, 1, 2, 3]
    assert points_earned({"total": 10, "paid_cents": 500, "is_closed": False}, 1) == 0
    assert supplier_score(10, 10, 2, 2, 100) > supplier_score(12, 10, 5, 2, 60)


def test_route_keeps_windows():
    stops = [{"id": "lisboa", "address": "Lisboa"}, {"id": "faro", "address": "Faro"}, {"id": "loule", "address": "Loulé"}]
    assert best_route(stops, "Faro")[0] == "faro"
    timed = [{"id": "late", "address": "Faro", "from": "16:00", "to": "18:00"}, {"id": "early", "address": "Lisboa", "from": "09:00", "to": "10:00"}]
    assert best_route(timed, "Faro") == ["early", "late"]


def test_questions_and_periods():
    assert when_of(" encomendas de marco ", "2026-02-10")[:2] == ("2025-03-01", "2025-03-31")
    assert when_of(" ultimos 7 dias ", "2026-12-20")[:2] == ("2026-12-14", "2026-12-20")
    assert amount_of("mais de 1.500 euros") == (True, 150000) and amount_of("mais de 3 encomendas") is None
    assert spans("month", "", "", "2026-03-31") == (("2026-03-01", "2026-03-31"), ("2026-02-01", "2026-02-28"))
    assert spans("year", "", "", "2028-02-29")[1] == ("2027-01-01", "2027-02-28")
