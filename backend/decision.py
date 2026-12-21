"""Explainable operational triage, computed without changing order history."""
from datetime import date

from advanced import date_age
from commercial import payment_summary
from operational import normalized, progress

PRIORITY_WEIGHTS = {
    "overdue": 30, "near_due": 15, "blocked": 15, "supplier_risk": 10,
    "inactivity": 10, "commercial_commitment": 10, "missing_items": 5, "manual_priority": 5,
}


def day_difference(value, today):
    try:
        return (date.fromisoformat(value) - date.fromisoformat(today)).days
    except (ValueError, TypeError):
        return None


def decide(order, today, settings, *, status=None, priorities=(), supplier_stats=None):
    status = status or {}
    weights = {**PRIORITY_WEIGHTS, **(settings.get("priority_weights") or {})}
    lines = progress(order.get("items") or [], order.get("delivery_completed", False))
    missing = [line for line in lines if line_amounts(line)["to_receive"] > 0]
    usable = [line for line in lines if line_amounts(line)["available_for_this_order"] > 0]
    questionable = any(not 0 <= line["delivered_qty"] <= line["received_qty"] <= line["qty"]
                       or order.get("delivery_completed") and line["delivered_qty"] != line["qty"] for line in lines)
    finished = bool(order.get("delivery_completed"))
    closed = bool(order.get("is_closed"))
    blocked = bool(order.get("blocked"))
    remaining = day_difference(order.get("due_date"), today)
    overdue = max(0, -(remaining or 0)) if not finished and not closed else 0
    stale = date_age(order.get("updated_at"), today)
    payment = order.get("payment") or payment_summary(order)
    finance = "not_due" if payment["total_cents"] == 0 else payment["status"]
    if order.get("payment_movements") and not payment["paid_cents"] and any(
        movement.get("kind") == "refund" for movement in order["payment_movements"]
    ):
        finance = "refunded"
    if finished:
        logistics = "delivered"
    elif not lines:
        logistics = "not_tracked"
    elif any(line["delivered_qty"] > 0 for line in lines):
        logistics = "partial_delivery"
    elif not missing:
        logistics = "available"
    elif any(line["received_qty"] > 0 for line in lines):
        logistics = "partial_receipt"
    else:
        logistics = "awaiting_receipt"

    blockers = []
    late_suppliers = set()
    for line in (() if finished or closed else missing):
        supplier_id = line.get("supplier_id") or order.get("supplier_id")
        supplier_delta = day_difference(line.get("supplier_due"), today)
        stats = (supplier_stats or {}).get(supplier_id, {})
        sample = stats.get("sample", 0)
        historically_late = sample >= 5 and stats.get("late", 0) * 5 >= sample * 2
        late = supplier_delta is not None and supplier_delta < 0
        if late or historically_late:
            late_suppliers.add(supplier_id or line.get("line_id") or line.get("name"))
        blockers.append({
            "kind": "supplier_late" if late else "item_pending",
            "item": line.get("name"), "line_id": line.get("line_id"),
            "supplier_id": supplier_id, "supplier_due": line.get("supplier_due"),
            "missing": line_amounts(line)["to_receive"],
        })
    if blocked and not closed:
        blockers.insert(0, {"kind": "explicit", "reason": order.get("blocked_reason") or "Bloqueio registado."})

    risk_days = settings.get("risk_days", 2)
    stale_days = settings.get("stale_days", 3)
    # The deadline factors are alternatives: their common maximum is counted only once.
    capacity = max(weights["overdue"], weights["near_due"]) + sum(
        weight for key, weight in weights.items() if key not in {"overdue", "near_due"}
    )
    manual_max = max(0, len(priorities) - 1)
    manual_rank = next((index for index, value in enumerate(priorities) if value["id"] == order.get("priority_id")), 0)
    factors = {
        "overdue": min(1, .75 + overdue * .05) if overdue else 0,
        "near_due": (risk_days + 1 - remaining) / (risk_days + 1) if not finished and remaining is not None and 0 <= remaining <= risk_days else 0,
        "blocked": int(blocked),
        "supplier_risk": int(bool(late_suppliers)),
        "inactivity": min(1, stale / stale_days) if stale is not None and stale >= stale_days else 0,
        "commercial_commitment": int(bool(order.get("commercial_commitment")) and not finished),
        "missing_items": int(bool(missing) and not finished),
        "manual_priority": manual_rank / manual_max if manual_max else 0,
    }
    points = {k: round(v * weights[k], 2) for k, v in factors.items() if v and weights[k] and not closed}
    score = 0 if not capacity else min(100, round(sum(points.values()) * 100 / capacity))
    level = next(label for threshold, label in ((80, "critical"), (60, "urgent"), (40, "attention"), (20, "watch"), (0, "normal")) if score >= threshold)

    supplier_late = sum(b["kind"] == "supplier_late" for b in blockers)
    client_due_soon = remaining is not None and 0 <= remaining <= risk_days
    stock_dependency = any(b.get("supplier_id") for b in blockers)
    payment_open = payment["outstanding_cents"] > 0
    handed = ("a entrega" if order.get("delivery_required") is True else
              "o levantamento" if order.get("delivery_required") is False else "a entrega ou o levantamento")
    evidence = []
    if not closed and not finished:
        if supplier_late:
            evidence.append(line_count(supplier_late, "artigo com prazo de fornecedor ultrapassado", "artigos com prazo de fornecedor ultrapassado"))
        if missing:
            evidence.append(line_count(len(missing), "linha por receber", "linhas por receber"))
        if usable:
            evidence.append(line_count(len(usable), "linha com unidades já recebidas por entregar", "linhas com unidades já recebidas por entregar"))
    if not closed and not order.get("assignee_id"):
        evidence.append("Sem responsável atribuído.")
    if not closed and finished and payment_open:
        evidence.append("Entrega ou levantamento registado; o saldo ainda está por regularizar.")

    if closed:
        action = ("none", "", "Encomenda fechada.", "", "neutral", None)
    elif blocked:
        action = ("unblock", "Resolver o bloqueio", order.get("blocked_reason") or "Existe um impedimento registado.",
                  "A encomenda mantém-se bloqueada.", "red", "context")
    elif questionable:
        action = ("review_quantities", "Rever as quantidades registadas", "A receção, a entrega e o estado atual não coincidem.",
                  "O fecho pode ficar incorreto.", "red", "items")
    elif finished:
        action = ("settle", "Regularizar o saldo antes do fecho", "A entrega já foi registada e ainda existe saldo por receber.",
                  "O saldo permanece em aberto.", "amber", "payments") if payment_open else (
                  "close", "Verificar o fecho da encomenda", "A entrega foi registada e não existe saldo por receber.",
                  "A encomenda permanece em aberto.", "green", "data")
    elif supplier_late:
        action = ("supplier", "Confirmar novo prazo com o fornecedor",
                  line_count(supplier_late, "artigo tem prazo de fornecedor ultrapassado", "artigos têm prazo de fornecedor ultrapassado"),
                  "A encomenda não pode sair completa enquanto faltarem artigos.", "red", "items")
    elif overdue:
        late_reason = "Prazo ultrapassado há " + ("1 dia." if overdue == 1 else f"{overdue} dias.")
        action = ("confirm_handover", f"Confirmar {handed} com urgência",
                  late_reason + " Os artigos já estão recebidos.",
                  "A entrega continua pendente.", "red", "items") if usable and not missing else (
                  "reschedule", "Rever o prazo com o cliente", late_reason,
                  "O atraso continua até à entrega ou à atualização do compromisso.", "red", "data")
    elif not order.get("assignee_id"):
        action = ("assign", "Atribuir responsável", "A encomenda ainda não tem ninguém responsável pelo seguimento.",
                  "Pode ficar sem acompanhamento.", "amber", "data")
    elif missing and usable:
        action = ("evaluate_partial", "Avaliar uma entrega parcial", "Há artigos disponíveis para entrega e outros ainda por receber.",
                  "Os artigos em falta continuam a impedir a entrega completa.", "amber", "items")
    elif missing:
        if stock_dependency:
            action = ("supplier", "Confirmar disponibilidade com o fornecedor", "Ainda faltam artigos e não há unidades recebidas por entregar.",
                      "A receção continua pendente.", "amber" if client_due_soon else "blue", "items")
        else:
            action = ("confirm_receipt", "Verificar os artigos por receber", "Há artigos em falta sem fornecedor identificado.",
                      "Não há um prazo de receção confirmado.", "amber" if client_due_soon else "blue", "items")
    elif remaining is None:
        action = ("set_due", "Definir prazo com o cliente", "Não existe um prazo válido registado.",
                  "Não é possível verificar atrasos.", "amber", "data")
    elif logistics in {"available", "partial_delivery"}:
        if normalized(status.get("name")) in {"pronta", "pronto", "cliente avisado", "cliente avisada"}:
            action = ("confirm_handover", f"Confirmar {handed} com o cliente",
                      "Os artigos estão recebidos e a saída ainda não está concluída.",
                      "Os artigos permanecem por entregar.", "amber" if client_due_soon else "green", "items")
        else:
            action = ("prepare", "Preparar a encomenda", "Os artigos estão recebidos e ainda não há entrega completa registada.",
                      "A encomenda continua por entregar.", "amber" if client_due_soon else "green", "items")
    else:
        action = ("follow_up", "Confirmar a próxima etapa", "A entrega ainda não está confirmada.",
                  "A encomenda mantém-se em aberto.", "blue", "data")

    code, label, reason, consequence, tone, section = action
    primary_sections = (
        ("history", "items", "payments", "attachments", "data", "context") if closed else
        ("payments", "items", "data", "context", "attachments", "history") if finished else
        ("items", "context", "payments", "data", "attachments", "history")
    )
    section_order = list(dict.fromkeys((section, *primary_sections))) if section else list(primary_sections)
    return {
        "priority_score": score, "priority_level": level, "factors": points, "days_overdue": overdue,
        "action_code": code, "next_action": label, "reason": reason, "if_ignored": consequence,
        "focus": {"code": code, "title": label, "reason": reason, "tone": tone, "section": section} if section else None,
        "section_order": section_order, "justification": evidence,
        "work": {"received_pending": len(missing), "available_lines": len(usable), "supplier_overdue_lines": supplier_late},
        "blockers": blockers,
        "dimensions": {"operational": status.get("name") or order.get("status_id"), "logistics": logistics,
                       "finance": finance, "risk": level, "block": "blocked" if blocked else "third_party" if not closed and any(b.get("supplier_id") for b in blockers) else "clear"},
    }


def line_count(amount, singular, plural):
    return f"{amount} {singular if amount == 1 else plural}."


def line_amounts(line):
    ordered, received, delivered = (line[key] for key in ("qty", "received_qty", "delivered_qty"))
    return {
        "available_for_this_order": round(max(0, received - delivered), 6),
        "to_receive": round(max(0, ordered - received), 6),
        "to_deliver": round(max(0, ordered - delivered), 6),
    }


def require_recorded_delivery(items, requested):
    if requested and any(line["delivered_qty"] < line["qty"] for line in items):
        raise ValueError("Registe as quantidades recebidas e entregues na ficha antes de confirmar a conclusão.")
