from datetime import date, timedelta

import pytest

from decision import PRIORITY_WEIGHTS, decide, line_amounts, require_recorded_delivery
from operational import rules, supplier_statistics

TODAY = "2026-12-21"
PRIORITIES = [{"id": name} for name in ("low", "normal", "high", "urgent")]


def order(**kwargs):
    return {"id": "test", "status_id": "confirmed", "assignee_id": "alice", "priority_id": "urgent",
            "due_date": "2026-12-16", "updated_at": "2026-12-10", "total": 400, "paid_cents": 40000,
            "items": [{"qty": 100, "received_qty": 70, "delivered_qty": 40, "name": "Teste",
                       "line_id": "line-one", "supplier_id": "supplier", "supplier_due": "2026-12-19"}],
            **kwargs}


def decision(**kwargs):
    return decide(order(**kwargs), TODAY, rules({}), status={"name": "Confirmada"}, priorities=PRIORITIES)


def test_dimensions_are_independent():
    result = decision(blocked=True, blocked_reason="Falta confirmação",
                      commercial_commitment=True)
    assert result["dimensions"] == {"operational": "Confirmada", "logistics": "partial_delivery",
                                    "finance": "paid", "risk": "critical", "block": "blocked"}
    assert result["priority_score"] == 100
    assert result["days_overdue"] == 5
    assert result["next_action"] == "Resolver o bloqueio"
    assert result["blockers"][1]["missing"] == 30
    assert result["blockers"][1]["kind"] == "supplier_late"


def test_deadline_factors_are_exclusive_and_score_bounded():
    for days in range(-60, 61):
        due = (date.fromisoformat(TODAY) + timedelta(days=days)).isoformat()
        result = decision(due_date=due)
        assert not {"overdue", "near_due"} <= result["factors"].keys()
        assert 0 <= result["priority_score"] <= 100
        assert result["days_overdue"] == max(0, -days)


def test_weights_can_be_disabled_and_reset():
    weights = {key: 0 for key in PRIORITY_WEIGHTS}
    assert decide(order(), TODAY, rules({"operational_rules": {"priority_weights": weights}}))["priority_score"] == 0
    weights["overdue"] = 100
    assert decide(order(), TODAY, rules({"operational_rules": {"priority_weights": weights}}))["priority_score"] == 100


def test_supplier_history_uses_pending_lines_and_minimum_sample():
    current = order(items=[{"qty": 10, "supplier_id": "s"}, {"qty": 10, "received_qty": 10, "supplier_id": "delivered"}])
    assert "supplier_risk" not in decide(current, TODAY, rules({}), supplier_stats={"s": {"sample": 4, "late": 4}, "delivered": {"sample": 10, "late": 10}})["factors"]
    assert decide(current, TODAY, rules({}), supplier_stats={"s": {"sample": 5, "late": 2}})["factors"]["supplier_risk"] == 10


def test_closed_has_no_priority_and_done_asks_for_settlement():
    assert decision(is_closed=True, blocked=True)["priority_score"] == 0
    assert decision(is_closed=True, blocked=True)["blockers"] == []
    result = decision(delivery_completed=True, paid_cents=1000, items=[])
    assert result["action_code"] == "settle" and result["days_overdue"] == 0


def test_partial_balance_and_completion_guard():
    line = order()["items"][0]
    assert line_amounts(line) == {"available_for_this_order": 30, "to_receive": 30, "to_deliver": 60}
    with pytest.raises(ValueError, match="Registe as quantidades"):
        require_recorded_delivery([line], True)
    require_recorded_delivery([line], False)
    require_recorded_delivery([{**line, "received_qty": 100, "delivered_qty": 100}], True)
    require_recorded_delivery([], True)

def test_supplier_distribution_discloses_empty_and_historical_samples():
    samples = [{"created_at": "2026-12-01", "items": [
        {"supplier_id": "s", "supplier_due": "2026-12-08", "received_at": f"2026-12-{day:02d}", "qty": 1, "received_qty": 1}
    ]} for day in (3, 5, 25)]
    history = supplier_statistics(samples, {"s", "empty"}, include_distribution=True)
    assert history["s"]["lead_median_days"] == 4 and history["s"]["sample"] == 3
    assert history["s"]["on_time_rate"] == pytest.approx(2 / 3)
    assert history["empty"]["lead_median_days"] is None and history["empty"]["on_time_rate"] is None
