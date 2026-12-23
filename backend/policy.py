"""Regras comerciais da empresa: preços, crédito, limites por cargo, entregas e levantamentos."""
import re
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

from commercial import cents, payment_summary
from operational import normalized

VAT_RATES = (23, 13, 6, 0)
DEFAULTS = {
    "default_vat": 23,
    "deposit_over_cents": None, "deposit_pct": 30,
    "min_margin_pct": None,
    "limits": {"member": {"discount_pct": None, "refund_cents": None, "cancel_cents": None},
               "manager": {"discount_pct": None, "refund_cents": None, "cancel_cents": None}},
    "max_attempts": 3, "max_stops": 20,
    "hold_days": 15, "pickup_slot_capacity": 0, "pickup_requires_payment": False,
    "credit_warning_pct": 80, "cost_alert_pct": 10,
    "zones": [], "messages": True, "auto_send": False,
    "loyalty": False, "points_per_euro": 1, "point_value_cents": 2, "points_minimum": 100,
    "daily_orders": None, "check_ean": False, "referral_cents": 0, "referral_min_cents": 0,
    "warranty_months": 36, "case_days": 15, "low_score": 2,
}


def policy(tenant) -> dict:
    saved = tenant.get("business_rules") or {}
    limits = {role: {**base, **((saved.get("limits") or {}).get(role) or {})} for role, base in DEFAULTS["limits"].items()}
    return {**DEFAULTS, **saved, "limits": limits}


def approver(p) -> bool:
    return p.role in ("admin", "manager") and not p.custom_role_id


def limit(p, key):
    """Limite de quem pede; None significa sem limite. A administração nunca tem limite."""
    if p.role == "admin" and not p.custom_role_id:
        return None
    return policy(p.tenant)["limits"]["manager" if approver(p) else "member"].get(key)


# Dinheiro ------------------------------------------------------------------------------------
def line_amount(item) -> Decimal:
    gross = Decimal(str(item["qty"])) * Decimal(str(item["unit_price"]))
    return gross * (100 - Decimal(str(item.get("discount_pct") or 0))) / 100


def line_cents(item) -> int:
    return int((line_amount(item) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def order_amount(items, discount_pct=0) -> Decimal:
    """Os portes não entram no desconto: são um custo à parte."""
    goods = sum((line_amount(i) for i in items if not i.get("shipping")), Decimal(0))
    fees = sum((line_amount(i) for i in items if i.get("shipping")), Decimal(0))
    return goods * (100 - Decimal(str(discount_pct or 0))) / 100 + fees


def vat_breakdown(order, default_rate) -> dict:
    """O PVP inclui IVA: daqui sai a base e o imposto de cada taxa."""
    groups = {}
    factor = (100 - Decimal(str(order.get("discount_pct") or 0))) / 100
    for item in order.get("items") or []:
        rate = item.get("vat_rate")
        rate = default_rate if rate is None else rate
        groups[rate] = groups.get(rate, Decimal(0)) + line_amount(item) * (1 if item.get("shipping") else factor)
    rows = []
    for rate, gross in sorted(groups.items(), reverse=True):
        total = int((gross * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        net = int((gross * 100 / (1 + Decimal(rate) / 100)).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        rows.append({"rate": rate, "net_cents": net, "vat_cents": total - net})
    return {"rows": rows, "net_cents": sum(r["net_cents"] for r in rows), "vat_cents": sum(r["vat_cents"] for r in rows)}


def margin_pct(items, discount_pct, default_rate):
    """Margem sobre a venda sem IVA, só com os artigos que têm custo."""
    net = cost = Decimal(0)
    for item in items:
        if item.get("cost") is None:
            continue
        rate = default_rate if item.get("vat_rate") is None else item["vat_rate"]
        net += line_amount(item) * (100 - Decimal(str(discount_pct or 0))) / 100 / (1 + Decimal(rate) / 100)
        cost += Decimal(str(item["qty"])) * Decimal(str(item["cost"]))
    return None if not net else float(((net - cost) / net * 100).quantize(Decimal("0.1")))


def deposit_missing(order, tenant) -> int:
    rule = policy(tenant)
    pay = payment_summary(order)
    pct = order.get("deposit_pct")
    if pct is None:
        threshold = rule["deposit_over_cents"]
        pct = rule["deposit_pct"] if threshold is not None and pay["total_cents"] >= threshold else 0
    needed = pay["total_cents"] * pct // 100
    return max(0, needed - pay["paid_cents"])


def order_gate(order, tenant) -> str:
    """O que impede a encomenda de sair. Vazio quando pode avançar."""
    if (order.get("approval") or {}).get("state") == "pending":
        return "Aguarda aprovação: " + " ".join(order["approval"]["reasons"])
    if order.get("client_pending"):
        return "Falta a resposta do cliente: " + ", ".join(order["client_pending"]) + "."
    if order.get("blocked"):
        return "Resolva o bloqueio antes de continuar."
    missing = deposit_missing(order, tenant)
    if missing:
        return f"Falta receber {euro(missing)} de sinal."
    return ""


def euro(value) -> str:
    units, pennies = divmod(abs(int(value)), 100)
    return ("-" if value < 0 else "") + f"{units:,}".replace(",", " ") + f",{pennies:02d} €"


# Crédito do cliente ----------------------------------------------------------------------------
def receivable(orders, terms_days, today) -> dict:
    """Só conta como vencido o que já foi entregue e passou o prazo combinado."""
    outstanding = overdue = 0
    oldest = None
    for order in orders:
        due = payment_summary(order)["outstanding_cents"]
        if due <= 0:
            continue
        outstanding += due
        if order.get("plan"):
            from planning import plan_parts
            late = [x for x in plan_parts(order) if x["left_cents"] and x["due"] < today]
            overdue += sum(x["left_cents"] for x in late)
            oldest = min([x["due"] for x in late] + ([oldest] if oldest else []), default=None)
            continue
        delivered = str(order.get("delivered_at") or "")[:10]
        if delivered:
            limit_day = (date.fromisoformat(delivered) + timedelta(days=terms_days or 0)).isoformat()
            if limit_day < today:
                overdue += due
                oldest = min(oldest or limit_day, limit_day)
    return {"outstanding_cents": outstanding, "overdue_cents": overdue, "overdue_since": oldest}


def lapsed(dates, today):
    """Cliente habitual (4 ou mais encomendas) parado há mais do dobro do seu ritmo."""
    days = sorted({date.fromisoformat(d[:10]) for d in dates if d})
    if len(days) < 4:
        return None
    gaps = sorted((b - a).days for a, b in zip(days, days[1:]))
    rhythm = max(7, gaps[len(gaps) // 2])
    quiet = (date.fromisoformat(today) - days[-1]).days
    return {"rhythm_days": rhythm, "quiet_days": quiet} if quiet > 2 * rhythm else None


# Fornecedores -----------------------------------------------------------------------------------
def closed_day(supplier, value: date) -> bool:
    if value.weekday() > 4:
        return True
    day = value.isoformat()
    return any(c["from"] <= day <= c["to"] for c in (supplier or {}).get("closures") or [])


def supplier_eta(supplier, today, days=None):
    """Prazo em dias úteis do fornecedor; férias e fecho não contam."""
    lead = days if days is not None else (supplier or {}).get("lead_days")
    if lead is None:
        return None
    value, left = date.fromisoformat(today), int(lead)
    for _ in range(800):
        if left <= 0 and not closed_day(supplier, value):
            break
        value += timedelta(days=1)
        if not closed_day(supplier, value):
            left -= 1
    return value.isoformat()


def source_for(product, supplier_id=None):
    sources = product.get("sources") or []
    wanted = supplier_id or product.get("supplier_id")
    return next((s for s in sources if s["supplier_id"] == wanted), None)


# Entregas -----------------------------------------------------------------------------------------
def zone_for(tenant, address):
    codes = re.findall(r"\b(\d{4})(?:-\d{3})?\b", address or "")
    text = normalized(address)
    for zone in policy(tenant)["zones"]:
        for prefix in zone.get("match") or []:
            if prefix.isdigit() and any(code.startswith(prefix) for code in codes):
                return zone
            if not prefix.isdigit() and normalized(prefix) and normalized(prefix) in text:
                return zone
    return None


def shipping_fee(zone, goods_cents) -> int:
    if not zone:
        return 0
    free = zone.get("free_over_cents")
    return 0 if free is not None and goods_cents >= free else zone.get("fee_cents") or 0


# Equipa --------------------------------------------------------------------------------------------
def absence(member, day):
    return next((a for a in member.get("absences") or [] if a["from"] <= day <= a["to"]), None)


def works(member, day) -> bool:
    days = member.get("workdays")
    return not absence(member, day) and (not days or date.fromisoformat(day).weekday() in days)


def stand_in(members, user_id, day, *, eligible=lambda m: True):
    """Segue os substitutos até encontrar alguém presente. Nunca entra em ciclo."""
    rows, seen, current = {m["user_id"]: m for m in members}, set(), user_id
    while current in rows and current not in seen:
        seen.add(current)
        away = absence(rows[current], day)
        if not away:
            return current if eligible(rows[current]) else None
        current = away.get("substitute_id")
    return None


def snapshot(order) -> dict:
    """O que o cliente confirmou."""
    return {"total": cents(order.get("total")), "due_date": order.get("due_date"),
            "delivery": bool(order.get("delivery_required")), "address": order.get("delivery_address") or "",
            "items": [[i["name"], i["qty"], i["unit_price"], i.get("discount_pct") or 0] for i in order.get("items") or []]}


def confirmation_changes(order) -> list:
    saved = (order.get("confirmation") or {}).get("snapshot")
    if not saved or order.get("is_closed"):
        return []
    now, changed = snapshot(order), []
    for key, text in (("items", "Artigos, quantidades ou preços"), ("total", "Total"), ("due_date", "Prazo"),
                      ("delivery", "Entrega ou levantamento"), ("address", "Morada")):
        if saved.get(key) != now[key]:
            changed.append(text)
    return changed
