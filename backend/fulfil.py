"""Único caminho por onde passam as quantidades: receber, separar, entregar, devolver e cancelar.

Regra do stock: o que chega para uma encomenda entra no físico e fica logo separado para ela; o que
sai para o cliente sai do físico. Por isso o disponível nunca conta duas vezes a mesma unidade."""
from decimal import Decimal

from fastapi import HTTPException

from commercial import cents, payment_summary
from core import day, new_id, now_iso
from inventory import SCALE, StockConflict, apply_stock, empty_stock
from operational import progress
from policy import order_amount
from uow import stock_enabled

ACTIVE = ("scheduled", "preparing", "ready", "out")


def today(p, offset=0):
    return day(p.tenant.get("timezone", "Europe/Lisbon"), offset)


def r3(value) -> float:
    return round(float(value), 3)


def to_milli(value) -> int:
    return int((Decimal(str(value)) * SCALE).to_integral_value())


def find_line(items, line_id):
    line = next((i for i in items if i.get("line_id") == line_id), None)
    if line is None:
        raise HTTPException(404, "Artigo não encontrado nesta encomenda.")
    return line


async def products_of(p, items) -> dict:
    ids = list({i["product_id"] for i in items if i.get("product_id")})
    if not ids:
        return {}
    return {row["id"]: row for row in await p.repo("products").find({"id": {"$in": ids}}, limit=1000)}


def parts(product):
    """Um conjunto mexe no stock dos seus componentes; um artigo simples mexe no seu."""
    if not product or product.get("type") == "service" or product.get("no_stock"):
        return []
    if product.get("components"):
        return [(c["product_id"], c["qty"]) for c in product["components"]]
    return [(product["id"], 1)]


async def ledger(p, product_id, location_id):
    row = await p.repo("inventory").find_one({"product_id": product_id, "location_id": location_id})
    return row or empty_stock(product_id, location_id)


async def move_stock(p, product_id, location_id, kind, quantity, *, order_id=None, line_id=None, note="",
                     request_id=None, line_limit=None, lot=None, expiry=None):
    if quantity <= 0:
        return None

    async def archive(key, rows):
        await p.repo("stock_archive").insert({"id": new_id(), **key, "movements": rows, "at": now_iso()})
    event = {"request_id": request_id or "mv-" + new_id(), "kind": kind, "quantity": quantity, "order_id": order_id,
             "line_id": line_id, "at": now_iso(), "actor_id": p.user_id, "by": p.name}
    event.update({k: v for k, v in (("note", note), ("lot", lot), ("expiry", expiry)) if v})
    try:
        return await apply_stock(p.repo("inventory"), empty_stock(product_id, location_id), event,
                                 line_limit=line_limit, archive=archive)
    except StockConflict as error:
        raise HTTPException(409, str(error)) from error


async def available(p, product, location_id) -> float:
    rows = []
    for product_id, factor in parts(product):
        stock = await ledger(p, product_id, location_id)
        rows.append((stock["on_hand"] - stock["reserved"]) / SCALE / factor)
    return max(0.0, r3(min(rows))) if rows else 0.0


async def shift_line(p, order, line, received, delivered, *, from_stock=False, product=None, loss=False, to_free=False, leaves=False, note="",
                     lot=None, expiry=None):
    """Acerta o stock com a diferença e só depois muda a linha. A linha é alterada no próprio objeto."""
    gain, out = r3(received - line["received_qty"]), r3(delivered - line["delivered_qty"])
    location = order.get("location_id")
    if line.get("service") or not (gain or out):
        line["received_qty"], line["delivered_qty"] = received, delivered
        return
    if from_stock and not (stock_enabled() and location and parts(product)):
        raise HTTPException(409, "Este artigo não tem stock registado neste estabelecimento.")
    if stock_enabled() and location and product:
        for product_id, factor in parts(product):
            keys = {"order_id": order["id"], "line_id": line["line_id"], "note": note}
            size = lambda value: to_milli(abs(value) * factor)  # noqa: E731

            async def ready():
                stock = await ledger(p, product_id, location)
                return next((h.get("ready", 0) for h in stock["holds"]
                             if (h["order_id"], h["line_id"]) == (order["id"], line["line_id"])), 0)
            if out < 0:  # corrigir uma entrega: só volta o que tinha saído do stock
                back = min(size(out), to_milli((line.get("issued_qty") or 0) * factor))
                await move_stock(p, product_id, location, "unissue", back, **keys)
            if gain > 0:
                await move_stock(p, product_id, location, "commit" if from_stock else "arrive", size(gain),
                                 lot=lot, expiry=expiry, **keys)
            elif gain < 0:
                held = min(size(gain), await ready())
                own = held if to_free else 0 if leaves else min(held, to_milli((line.get("from_stock_qty") or 0) * factor))
                if to_free:  # recebido antes de haver stock registado: entra agora
                    await move_stock(p, product_id, location, "return_in", size(gain) - held, **keys)
                if not loss:
                    await move_stock(p, product_id, location, "uncommit", own, **keys)
                await move_stock(p, product_id, location, "loss" if loss else "unarrive", held if loss else held - own, **keys)
            if out > 0:
                sent = min(size(out), await ready())
                await move_stock(p, product_id, location, "issue", sent, **keys)
        stocked = bool(parts(product))
        if stocked and out > 0:
            line["issued_qty"] = r3((line.get("issued_qty") or 0) + out)
        elif stocked and out < 0:
            line["issued_qty"] = max(0, r3((line.get("issued_qty") or 0) + out))
    if from_stock and gain > 0:
        line["from_stock_qty"] = r3((line.get("from_stock_qty") or 0) + gain)
    elif gain < 0:
        line["from_stock_qty"] = max(0, r3((line.get("from_stock_qty") or 0) + gain))
    line["received_qty"], line["delivered_qty"] = received, delivered


def stamp_reception(p, line, before):
    """A data de receção pertence à quantidade recebida por completo."""
    full, was_full = line["received_qty"] == line["qty"], before == line["qty"]
    line["received_at"] = ((line.get("received_at") if was_full else None) or now_iso()) if full else None
    line["received_on"] = ((line.get("received_on") if was_full else None) or today(p)) if full else None
    line["reserved_qty"] = min(line.get("reserved_qty", 0), max(0, line["received_qty"] - line["delivered_qty"]))


def lines_of(order) -> list:
    rows = progress(order.get("items") or [], order.get("delivery_completed", False))
    for line in rows:
        line["line_id"] = line.get("line_id") or new_id()
    return rows


def settle_items(order, items) -> dict:
    """Total, conclusão e datas que resultam das linhas."""
    open_goods = [i for i in items if not i.get("shipping")]
    completed = bool(open_goods) and all(i["delivered_qty"] >= i["qty"] for i in open_goods)
    if completed:
        for line in items:
            if line.get("shipping"):
                line["delivered_qty"] = line["received_qty"] = line["qty"]
    return {"items": items, "total": cents(order_amount(items, order.get("discount_pct"))) / 100,
            "delivery_completed": completed,
            "delivered_at": (order.get("delivered_at") or now_iso()) if completed else None}


async def save_order(p, order, changes, *, push=None, scope=True):
    """Grava só se ninguém mexeu entretanto. Devolve a encomenda já atualizada."""
    changes = {**changes, "updated_at": now_iso()}
    update = {"$set": changes, **({"$push": push} if push else {})}
    result = await p.repo("orders").update_one(
        {"id": order["id"], "updated_at": order.get("updated_at"), **(p.edit_scope() if scope else {})}, update)
    if not result.matched_count:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")
    fresh = {**order, **changes}
    for key, value in (push or {}).items():
        fresh[key] = [*(order.get(key) or []), value]
    return fresh


def fresh_or_409(order, expected):
    if expected != order.get("updated_at"):
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")


# Dinheiro que volta ao cliente -------------------------------------------------------------------
async def give_back(p, order, amount, mode, method, reason, changes, push):
    """Reembolsa ou guarda em crédito, dentro do que foi mesmo pago."""
    amount = min(int(amount), order.get("paid_cents", 0))
    if amount <= 0 or mode == "none":
        return 0
    from policy import euro, limit
    ceiling = limit(p, "refund_cents")
    if ceiling is not None and amount > ceiling:
        raise HTTPException(403, f"O seu limite para devolver dinheiro é {euro(ceiling)}. Peça a um gestor.")
    if not p.can("payment:manage"):
        raise HTTPException(403, "Não tem permissão para devolver dinheiro.")
    if mode == "credit":
        await add_credit(p, order.get("customer_id"), amount, reason, order["id"])
    push["payment_movements"] = {"id": new_id(), "kind": "refund", "purpose": "standard", "amount_cents": amount,
                                 "method": "credit" if mode == "credit" else method, "reference": reason[:120],
                                 "at": now_iso(), "by": p.name}
    changes["paid_cents"] = order.get("paid_cents", 0) - amount
    return amount


async def add_credit(p, customer_id, amount, reason, order_id=None):
    """Conta-corrente de crédito do cliente. Um valor negativo gasta crédito."""
    customer = await p.repo("customers").find_one({"id": customer_id}) if customer_id else None
    if not customer:
        raise HTTPException(422, "Para usar crédito, a encomenda precisa de um cliente registado.")
    balance = customer.get("credit_cents", 0) + amount
    if balance < 0:
        raise HTTPException(409, "O cliente não tem crédito suficiente.")
    result = await p.repo("customers").update_one(
        {"id": customer_id, "credit_cents": customer.get("credit_cents")},
        {"$set": {"credit_cents": balance}, "$push": {"credit_movements": {
            "$each": [{"id": new_id(), "amount_cents": amount, "reason": reason[:200], "order_id": order_id,
                       "at": now_iso(), "by": p.name}], "$slice": -200}}})
    if not result.matched_count:
        raise HTTPException(409, "O crédito do cliente mudou entretanto. Tente novamente.")


async def active_shipments(p, order_id):
    return await p.repo("shipments").find({"order_id": order_id, "state": {"$in": list(ACTIVE)}}, limit=100)


async def close_shipments(p, order_id, reason):
    await p.repo("shipments").update_many({"order_id": order_id, "state": {"$in": list(ACTIVE)}},
                                          {"$set": {"state": "cancelled", "cancel_reason": reason, "updated_at": now_iso()}})


async def trim_shipments(p, order):
    """As saídas em curso nunca prometem mais do que falta entregar."""
    left = {i["line_id"]: r3(i["qty"] - i["delivered_qty"]) for i in lines_of(order)}
    for row in await p.repo("shipments").find({"order_id": order["id"], "state": {"$in": list(ACTIVE)}}, sort=[("created_at", 1)], limit=100):
        lines = []
        for line in row["lines"]:
            qty = min(line["qty"], left.get(line["line_id"], 0))
            left[line["line_id"]] = r3(left.get(line["line_id"], 0) - qty)
            if qty > 0:
                lines.append({**line, "qty": qty})
        if lines != row["lines"]:
            changes = {"lines": lines} if lines else {"state": "cancelled", "cancel_reason": "Quantidades acertadas na encomenda"}
            await p.repo("shipments").update_one({"id": row["id"]}, {"$set": {**changes, "updated_at": now_iso()}})


async def drop_allocations(p, order_id, line_id=None, qty=None):
    """O que já não é preciso deixa de estar destinado à encomenda; a compra segue para o stock."""
    query = {"state": {"$in": ["draft", "sent", "confirmed", "partial"]}, "lines.allocations.order_id": order_id}
    for purchase in await p.repo("purchases").find(query, limit=200):
        for line in purchase["lines"]:
            for part in line["allocations"]:
                if part["order_id"] == order_id and (line_id is None or part["line_id"] == line_id):
                    drop = part["qty"] - part.get("received", 0) if qty is None else min(qty, part["qty"] - part.get("received", 0))
                    part["qty"] = r3(part["qty"] - drop)
                    if qty is not None:
                        qty = r3(qty - drop)
            line["allocations"] = [a for a in line["allocations"] if a["qty"] > 0]
        await p.repo("purchases").update_one({"id": purchase["id"], "updated_at": purchase["updated_at"]},
                                             {"$set": {"lines": purchase["lines"], "updated_at": now_iso()}})


async def drop_quantity(p, order, line, qty, destination, product):
    """Retira unidades por entregar: primeiro as que ainda não chegaram, depois as recebidas."""
    open_qty = r3(line["qty"] - line["delivered_qty"])
    if qty <= 0 or qty > open_qty:
        raise HTTPException(422, f"{line['name']}: só pode cancelar até {open_qty:g}.")
    arrived = max(0, r3(qty - (line["qty"] - line["received_qty"])))
    if line.get("service"):
        line["qty"] = r3(line["qty"] - qty)
        line["received_qty"] = line["qty"]
        return 0
    if qty > arrived:
        await drop_allocations(p, order["id"], line["line_id"], r3(qty - arrived))
    if arrived:
        if destination not in ("stock", "supplier", "loss"):
            raise HTTPException(422, f"{line['name']}: indique o destino das {arrived:g} unidades já recebidas.")
        await shift_line(p, order, line, r3(line["received_qty"] - arrived), line["delivered_qty"], product=product,
                         loss=destination == "loss", to_free=destination == "stock", leaves=destination == "supplier", note={"stock": "Cancelado: ficou em stock",
                         "supplier": "Cancelado: devolvido ao fornecedor", "loss": "Cancelado: perda"}[destination])
    line["qty"] = r3(line["qty"] - qty)
    return arrived


def refund_due(order, new_total) -> int:
    """Quanto foi pago a mais depois de o total baixar."""
    after = max(0, cents(new_total) - (order.get("returned_cents") or 0))
    return max(0, payment_summary(order)["paid_cents"] - after)
