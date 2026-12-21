"""Pure rules for order collections, payments, locations and quoting."""
from decimal import Decimal, ROUND_HALF_UP

def cents(value):
    return int((Decimal(str(value or 0)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))

# Totals are stored as non-negative two-decimal EUR numbers. Round each
# order before aggregation so arithmetic and filtering use integer cents.
def outstanding_cents_expr():
    total_in_cents = {"$floor": {"$add": [{"$multiply": [{"$ifNull": ["$total", 0]}, 100]}, 0.5]}}
    return {"$subtract": [total_in_cents, {"$ifNull": ["$paid_cents", 0]}]}


def outstanding_orders_filter():
    return {"is_closed": False, "$expr": {"$gt": [outstanding_cents_expr(), 0]}}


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
    if order.get("cancellation"):
        return {"total_cents": total, "paid_cents": paid, "outstanding_cents": 0, "status": "cancelled"}
    return {"total_cents": total, "paid_cents": paid, "outstanding_cents": max(0, total-paid),
            "status": "paid" if total and paid >= total else "partial" if paid else "unpaid"}

def location_name(tenant, identifier):
    return next((s["name"] for s in tenant.get("locations", []) if s["id"] == identifier), "")
