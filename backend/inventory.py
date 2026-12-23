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


# O que cada movimento faz ao físico, à reserva por usar e ao que já está separado para a encomenda.
#   quantity (hold) = reservado à espera; ready (hold) = já recebido ou separado, pronto a sair.
FREE = {"receive": 1, "return_in": 1, "count_in": 1, "transfer_in": 1,
        "adjust_out": -1, "count_out": -1, "transfer_out": -1, "supplier_return": -1}
READY = {"arrive": (1, 1), "unissue": (1, 1), "issue": (-1, -1), "unarrive": (-1, -1), "loss": (-1, -1),
         "commit": (0, 1), "uncommit": (0, -1)}


def _lots(lots, quantity, movement):
    """Entradas guardam lote e validade; as saídas gastam primeiro o que vence mais cedo."""
    lots = [dict(lot) for lot in lots]
    if quantity > 0 and movement.get("lot"):
        same = next((x for x in lots if x["lot"] == movement["lot"] and x.get("expiry") == movement.get("expiry")), None)
        if same:
            same["quantity"] += quantity
        else:
            lots.append({"lot": movement["lot"], "expiry": movement.get("expiry"), "quantity": quantity})
    elif quantity < 0:
        left = -quantity
        for lot in sorted(lots, key=lambda x: (x.get("expiry") or "9999", x["lot"])):
            used = min(left, lot["quantity"])
            lot["quantity"] -= used
            left -= used
    return [lot for lot in lots if lot["quantity"] > 0]


def next_stock(stock, movement, line_limit=None):
    """Return a new ledger, or None for an identical idempotent retry."""
    previous = next((x for x in stock["movements"] if x["request_id"] == movement["request_id"]), None)
    if previous:
        keys = ("kind", "quantity", "order_id", "line_id", "actor_id")
        if any(previous.get(k) != movement.get(k) for k in keys):
            raise StockConflict("Este identificador já corresponde a outro movimento.")
        return None
    if len(stock["movements"]) >= MAX_MOVEMENTS:
        raise StockConflict("Limite de movimentos deste registo. Exporte o histórico antes de continuar.")

    total, reserved = stock["on_hand"], stock["reserved"]
    quantity, kind = movement["quantity"], movement["kind"]
    available = total - reserved
    holds = [dict(hold) for hold in stock["holds"]]
    physical = 0
    if kind in FREE:
        physical = FREE[kind] * quantity
        if physical < 0 and quantity > available:
            raise StockConflict("A saída ultrapassa o stock disponível. As reservas estão protegidas.")
    elif kind in {"reserve", "release"} or kind in READY:
        key = (movement["order_id"], movement["line_id"])
        existing = next((h for h in holds if (h["order_id"], h["line_id"]) == key), None)
        if not existing:
            existing = {"order_id": key[0], "line_id": key[1], "quantity": 0}
            holds.append(existing)
        current, ready = existing["quantity"], existing.get("ready", 0)
        if kind == "reserve":
            if quantity > available:
                raise StockConflict("Stock disponível insuficiente para esta reserva.")
            if line_limit is None or quantity + current > floor(Decimal(str(line_limit)) * SCALE):
                raise StockConflict("A reserva ultrapassa a quantidade por receber deste artigo.")
            existing["quantity"] += quantity
            reserved += quantity
        elif kind == "release":
            if quantity > current:
                raise StockConflict("Não pode libertar mais do que está reservado nesta linha.")
            existing["quantity"] -= quantity
            reserved -= quantity
        elif kind == "commit":
            used = min(current, quantity)
            if quantity - used > available:
                raise StockConflict("Stock disponível insuficiente para este artigo.")
            existing["quantity"] -= used
            existing["ready"] = ready + quantity
            reserved += quantity - used
        else:
            sign, held = READY[kind]
            if held < 0 and quantity > ready:
                raise StockConflict("O movimento ultrapassa o que está separado para esta encomenda.")
            existing["ready"] = ready + held * quantity
            reserved += held * quantity
            physical = sign * quantity
        if existing["quantity"] == 0 and not existing.get("ready"):
            holds.remove(existing)
    else:
        raise ValueError("Movimento desconhecido.")
    total += physical
    if total > MAX_QUANTITY:
        raise StockConflict("Esta receção excede a capacidade máxima do registo.")
    if len(stock["movements"]) + 1 + len(holds) > MAX_MOVEMENTS:
        raise StockConflict("O limite do registo preserva espaço para libertar todas as reservas existentes.")
    result = {**stock, "version": stock["version"] + 1, "on_hand": total, "reserved": reserved,
              "holds": holds, "movements": [*stock["movements"], movement]}
    lots = _lots(stock.get("lots") or [], physical, movement)
    if lots or stock.get("lots"):
        result["lots"] = lots
    return result


KEEP_MOVEMENTS = 400


async def apply_stock(repo, base, movement, line_limit=None, archive=None):
    """A competing writer must re-read and re-check availability before retry."""
    from pymongo.errors import DuplicateKeyError
    key = {k: base[k] for k in ("product_id", "location_id")}
    for _ in range(8):
        current = await repo.find_one(key)
        next_record = next_stock(current or base, movement, line_limit)
        if next_record is None:
            return current
        if archive and len(next_record["movements"]) > MAX_MOVEMENTS - 500:
            await archive(key, next_record["movements"][:-KEEP_MOVEMENTS])
            next_record = {**next_record, "movements": next_record["movements"][-KEEP_MOVEMENTS:]}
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
