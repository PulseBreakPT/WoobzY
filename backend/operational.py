"""Deterministic operational rules; no external AI or inferred inventory."""
from datetime import date
from difflib import SequenceMatcher
from math import isfinite
from statistics import median
import re
import unicodedata

DEFAULT_RULES = {"risk_days": 2, "escalation_days": 3, "auto_priority": False, "auto_assign": False, "stale_days": 3, "sla_days": 7, "stage_sla": {}}

def rules(tenant):
    return {**DEFAULT_RULES, **(tenant.get("operational_rules") or {})}

def normalized(value):
    return " ".join(re.findall(r"\w+", unicodedata.normalize("NFKD", str(value or "")).encode("ascii", "ignore").decode().lower()))

def similar(a, b):
    a, b = normalized(a), normalized(b)
    if not a or not b:
        return False
    if a == b:
        return True
    return min(len(a), len(b)) >= 5 and SequenceMatcher(None, a, b).ratio() >= .82

def success_status(status):
    name = normalized(status.get("name"))
    return bool(status.get("closed")) and (name in {"entregue", "levantada", "levantado"} or status.get("requires_delivery") is True)

def progress(items, completed=False):
    result = []
    for item in items:
        qty = float(item["qty"])
        received = float(item.get("received_qty", qty if completed else 0))
        delivered = float(item.get("delivered_qty", qty if completed else 0))
        result.append({**item, "received_qty": received, "delivered_qty": delivered})
    return result

def validate_progress(qty, received, delivered):
    if not all(isfinite(x) for x in (qty, received, delivered)) or not 0 <= delivered <= received <= qty:
        raise ValueError("As quantidades devem cumprir: entregues ≤ recebidas ≤ encomendadas.")

def risk(order, today, settings, supplier_history=None):
    if order.get("is_closed"):
        return {"level": "none", "reason": "", "action": ""}
    if order.get("blocked"):
        return {"level": "high", "reason": "Encomenda bloqueada", "action": order.get("blocked_reason") or "Resolver o impedimento e atualizar a ficha."}
    if order.get("delivery_completed"):
        return {"level": "none", "reason": "", "action": ""}
    from advanced import attention
    flags = attention(order, today, settings)
    if order.get("due_date") and order["due_date"] >= today and any(f["kind"] in ("sla", "stale") for f in flags):
        flag = next(f for f in flags if f["kind"] in ("sla", "stale"))
        return {"level": "high", "reason": flag["reason"], "action": flag["action"]}
    due = order.get("due_date")
    if not due:
        return {"level": "attention", "reason": "Sem prazo", "action": "Definir prazo com o cliente."}
    try:
        remaining = (date.fromisoformat(due) - date.fromisoformat(today)).days
    except (TypeError, ValueError):
        return {"level": "attention", "reason": "Prazo inválido", "action": "Rever a data da encomenda."}
    lines = progress(order.get("items", []))
    missing = any(i["received_qty"] < i["qty"] for i in lines)
    if remaining < 0:
        return {"level": "high", "reason": "Prazo ultrapassado", "action": "Confirmar situação e acordar novo prazo."}
    if any(i.get("supplier_due") and i["supplier_due"] < today and i["received_qty"] < i["qty"] for i in lines):
        return {"level": "high", "reason": "Prazo de receção do fornecedor ultrapassado", "action": "Contactar o fornecedor dos artigos em falta."}
    for stats in (supplier_history or {}).values():
        if remaining <= settings["risk_days"] + 2 and stats["sample"] >= 5 and stats["late"] / stats["sample"] >= .4:
            return {"level": "high", "reason": "Fornecedor com histórico de receções em atraso", "action": "Confirmar disponibilidade e prazo com o fornecedor."}
    if remaining <= settings["risk_days"] and missing:
        return {"level": "high", "reason": "Prazo próximo e artigos ainda não recebidos", "action": "Confirmar quantidades e disponibilidade com o fornecedor."}
    if remaining <= settings["risk_days"]:
        return {"level": "attention", "reason": "Prazo próximo", "action": "Confirmar preparação e entrega com o cliente."}
    if not order.get("assignee_id"):
        return {"level": "attention", "reason": "Sem responsável", "action": "Atribuir a encomenda."}
    return {"level": "none", "reason": "", "action": ""}
    
def workload(order, today):
    weight = 1 + min(len(order.get("items", [])), 20) / 5
    if order.get("due_date") and order["due_date"] <= today:
        weight += 3
    if order.get("delivery_required") and not order.get("delivery_completed"):
        weight += 1
    return weight

def supplier_statistics(orders, supplier_ids, *, include_distribution=False):
    result = {sid: {"sample": 0, "late": 0, "lead_days_total": 0, "lead_sample": 0} for sid in supplier_ids}
    lead_samples = {sid: [] for sid in supplier_ids}
    for order in orders:
        for i in order.get("items", []):
            sid, due, received = i.get("supplier_id"), i.get("supplier_due"), i.get("received_at")
            if sid in result and due and received and i.get("received_qty", 0) == i["qty"]:
                result[sid]["sample"] += 1
                result[sid]["late"] += int((i.get("received_on") or received[:10]) > due)
            if sid in result and received and i.get("received_qty", 0) == i["qty"] and order.get("created_at"):
                try:
                    days = (date.fromisoformat(i.get("received_on") or received[:10]) - date.fromisoformat(order["created_at"][:10])).days
                    if days >= 0:
                        result[sid]["lead_days_total"] += days
                        result[sid]["lead_sample"] += 1
                        if include_distribution:
                            lead_samples[sid].append(days)
                except (TypeError, ValueError):
                    pass
    if include_distribution:
        for sid, stats in result.items():
            leads = lead_samples[sid]
            stats["lead_median_days"] = median(leads) if leads else None
            stats["on_time_rate"] = (stats["sample"] - stats["late"]) / stats["sample"] if stats["sample"] else None
    return result
