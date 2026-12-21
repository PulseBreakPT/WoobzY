"""One ledger per tenant/product/location; balances and replay records commit together."""
from decimal import Decimal
from math import floor

SCALE = 1000
MAX_QUANTITY = 1_000_000_000  # 1 million units
MAX_MOVEMENTS = 2000


class StockConflict(ValueError):
    pass


def milli(value):
    quantity = Decimal(str(value)) * SCALE
    if not quantity.is_finite() or quantity <= 0 or quantity > MAX_QUANTITY or quantity % 1:
        raise ValueError("Indique uma quantidade positiva com até três casas decimais.")
    return int(quantity)


def as_quantity(value):
    return value / SCALE


def empty_stock(product_id, location_id):
    return {"product_id": product_id, "location_id": location_id, "version": 0,
            "on_hand": 0, "reserved": 0, "holds": [], "movements": []}


def next_stock(stock, movement, line_limit=None):
    """Return a new ledger, or None for an identical idempotent retry."""
    previous = next((x for x in stock["movements"] if x["request_id"] == movement["request_id"]), None)
    if previous:
        keys = ("kind", "quantity", "order_id", "line_id", "actor_id")
        if any(previous.get(k) != movement.get(k) for k in keys):
            raise StockConflict("Este identificador já corresponde a outro movimento.")
        return None
    if len(stock["movements"]) >= MAX_MOVEMENTS:
        raise StockConflict("Limite de movimentos deste piloto. Exporte o histórico antes de continuar.")

    total, reserved = stock["on_hand"], stock["reserved"]
    quantity, kind = movement["quantity"], movement["kind"]
    available = total - reserved
    holds = [dict(hold) for hold in stock["holds"]]
    if kind == "receive":
        if total + quantity > MAX_QUANTITY:
            raise StockConflict("Esta receção excede a capacidade máxima do registo.")
        total += quantity
    elif kind == "adjust_out":
        if quantity > available:
            raise StockConflict("A saída ultrapassa o stock disponível. As reservas estão protegidas.")
        total -= quantity
    elif kind in {"reserve", "release"}:
        key = (movement["order_id"], movement["line_id"])
        existing = next((h for h in holds if (h["order_id"], h["line_id"]) == key), None)
        current = existing["quantity"] if existing else 0
        if kind == "reserve":
            if quantity > available:
                raise StockConflict("Stock disponível insuficiente para esta reserva.")
            if line_limit is None or quantity + current > floor(Decimal(str(line_limit)) * SCALE):
                raise StockConflict("A reserva ultrapassa a quantidade por receber deste artigo.")
            if not existing:
                existing = {"order_id":key[0], "line_id":key[1], "quantity":0}
                holds.append(existing)
            existing["quantity"] += quantity
            reserved += quantity
        else:
            if quantity > current:
                raise StockConflict("Não pode libertar mais do que está reservado nesta linha.")
            existing["quantity"] -= quantity
            reserved -= quantity
            if existing["quantity"] == 0:
                holds.remove(existing)
    else:
        raise ValueError("Movimento desconhecido.")
    if len(stock["movements"]) + 1 + len(holds) > MAX_MOVEMENTS:
        raise StockConflict("O limite do piloto preserva espaço para libertar todas as reservas existentes.")
    return {**stock, "version": stock["version"] + 1, "on_hand": total, "reserved": reserved,
            "holds": holds, "movements": [*stock["movements"], movement]}


async def apply_stock(repo, base, movement, line_limit=None):
    """A competing writer must re-read and re-check availability before retry."""
    from pymongo.errors import DuplicateKeyError
    key = {k: base[k] for k in ("product_id", "location_id")}
    for _ in range(8):
        current = await repo.find_one(key)
        next_record = next_stock(current or base, movement, line_limit)
        if next_record is None:
            return current
        if current is None:
            try:
                await repo.insert(next_record)
                return next_record
            except DuplicateKeyError:
                continue
        result = await repo.update_one({**key, "version": current["version"]},
            {"$set": {k: v for k, v in next_record.items() if k != "tenant_id"}})
        if result.matched_count:
            return next_record
    raise StockConflict("O stock mudou entretanto. Atualize e tente novamente.")
