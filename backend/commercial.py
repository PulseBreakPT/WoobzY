"""Pure rules for order collections, payments, locations and quoting."""
from decimal import Decimal, ROUND_HALF_UP

def cents(value):
    return int((Decimal(str(value or 0)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))

def payment_balance(total, paid, amount, kind):
    if amount <= 0 or kind not in ("payment", "refund"):
        raise ValueError("Movimento inválido.")
    result = paid + (amount if kind == "payment" else -amount)
    if result < 0:
        raise ValueError("O reembolso ultrapassa o montante recebido.")
    if result > cents(total):
        raise ValueError("O pagamento ultrapassa o valor da encomenda.")
    return result

def payment_summary(order):
    total = cents(order.get("total"))
    paid = order.get("paid_cents", 0)
    return {"total_cents": total, "paid_cents": paid, "outstanding_cents": max(0, total-paid),
            "status": "paid" if total and paid >= total else "partial" if paid else "unpaid"}

def location_name(tenant, identifier):
    return next((s["name"] for s in tenant.get("locations", []) if s["id"] == identifier), "")
