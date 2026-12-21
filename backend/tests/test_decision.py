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


def test_blocker_precedes_deadline_and_owner_but_never_revives_closed():
    result = decision(blocked=True, blocked_reason="Falta confirmação", assignee_id=None)
    assert result["focus"] == {"code":"unblock", "title":"Resolver o bloqueio", "reason":"Falta confirmação",
                               "tone":"red", "section":"context"}
    assert result["section_order"] == ["context", "items", "payments", "data", "attachments", "history"]
    closed_result = decision(is_closed=True, blocked=True, assignee_id=None)
    assert closed_result["focus"] is None and not closed_result["next_action"]
    assert closed_result["section_order"][0] == "history"
    assert closed_result["justification"] == []


def test_confirmed_delivery_prioritizes_actual_balance_before_attribution():
    result = decision(delivery_completed=True, items=[], paid_cents=500, assignee_id=None)
    assert result["focus"]["code"] == "settle" and result["section_order"][0] == "payments"
    assert result["days_overdue"] == 0
    assert decision(delivery_completed=True, items=[], assignee_id=None)["focus"]["code"] == "close"


def test_even_confirmed_delivery_requires_review_when_line_data_disagrees():
    assert decision(delivery_completed=True)["focus"]["code"] == "review_quantities"


def test_supplier_delay_or_client_commitment_gets_attention_before_owner():
    late_supplier = decision(assignee_id=None)
    assert late_supplier["focus"]["code"] == "supplier"
    assert late_supplier["section_order"][0] == "items"
    assert late_supplier["work"]["supplier_overdue_lines"] == 1
    late_client = decision(assignee_id=None, due_date="2026-12-20",
                           items=[{"qty": 2, "received_qty": 0}])
    assert late_client["focus"]["code"] == "reschedule"
    assert late_client["focus"]["reason"] == "Prazo ultrapassado há 1 dia."


def test_never_suggest_partial_delivery_when_all_received_units_have_already_left():
    result = decision(due_date="2026-12-29",
                      items=[{"qty": 3, "received_qty": 1, "delivered_qty": 1, "supplier_id": "s"}])
    assert result["focus"]["code"] == "supplier"
    assert result["work"]["available_lines"] == 0
    assert decision(due_date="2026-12-29",
                    items=[{"qty": 3, "received_qty": 2, "delivered_qty": 1}])["focus"]["code"] == "evaluate_partial"
    assert decision(due_date="2026-12-29",
                    items=[{"qty": 3, "received_qty": 1, "delivered_qty": 1}])["focus"]["code"] == "confirm_receipt"


def test_handover_state_and_data_gaps_are_distinct():
    ready = order(due_date=TODAY, delivery_required=False,
                  items=[{"qty": 1, "received_qty": 1, "delivered_qty": 0}])
    result = decide(ready, TODAY, rules({}), status={"name":"Pronta"})
    assert result["focus"] == {"code":"confirm_handover", "title":"Confirmar o levantamento com o cliente",
                               "reason":"Os artigos estão recebidos e a saída ainda não está concluída.",
                               "tone":"amber", "section":"items"}
    assert decision(items=ready["items"], due_date=None)["focus"]["code"] == "set_due"
    for status in ("Nova", "Pronta", "Em preparação"):
        selected = decide(ready, TODAY, rules({}), status={"name":status})
        assert set(selected["section_order"]) == {"items", "payments", "data", "context", "attachments", "history"}
        assert len(selected["section_order"]) == 6
        assert selected["focus"]["section"] == selected["section_order"][0]


def test_overdue_but_ready_prioritizes_handover_instead_of_waiting_for_new_date():
    result = decision(due_date="2026-12-20", items=[{"qty": 2, "received_qty": 2, "delivered_qty": 0}])
    assert result["focus"]["code"] == "confirm_handover"
    assert result["focus"]["tone"] == "red"
    assert result["section_order"][0] == "items"


def test_supplier_due_coverage_counts_completed_dated_lines_only():
    from operational import supplier_statistics
    line = {"supplier_id": "s", "qty": 2, "received_qty": 2, "received_on": "2026-12-20"}
    order = {"created_at": "2026-12-10", "items": [
        {**line, "supplier_due": "2026-12-19"}, line,
        {**line, "received_qty": 1}, {**line, "received_on": ""}, {**line, "received_on": "2026-12-09"},
        {**line, "supplier_id": "other"},
    ]}
    stats = supplier_statistics([order], {"s"}, include_distribution=True)["s"]
    assert stats["complete_dated_lines"] == 2
    assert (stats["sample"], stats["late"], stats["lead_sample"]) == (1, 1, 2)
    assert "complete_dated_lines" not in supplier_statistics([order], {"s"})["s"]
