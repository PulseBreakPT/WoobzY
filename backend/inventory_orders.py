"""Protect the link between pilot stock and sandbox orders."""
from decimal import Decimal

from fastapi import HTTPException

from core import now_iso
from inventory import SCALE, StockConflict, apply_stock
from operational import normalized
from uow import stock_enabled


async def order_holds(p, order_id):
    return await p.repo("inventory").find({"holds.order_id": order_id}, limit=101) if stock_enabled() else []


async def validate_stock_links(p, old, updated, status=None):
    """Call before replacing order fields. Returns ledgers to release on cancellation."""
    ledgers = await order_holds(p, old["id"])
    if not ledgers:
        return []
    if updated.get("is_closed") and normalized((status or {}).get("name")) in {"cancelada", "cancelado"}:
        return ledgers
    waiting = any(h["order_id"] == old["id"] and h["quantity"] for ledger in ledgers for h in ledger["holds"])
    if (updated.get("is_closed") or updated.get("delivery_completed")) and waiting:
        raise HTTPException(409, "Liberte as reservas de stock partilhado antes de concluir a encomenda.")
    if updated.get("location_id") != old.get("location_id"):
        raise HTTPException(409, "Liberte as reservas de stock antes de mudar de estabelecimento.")
    lines = {i.get("line_id"): i for i in updated.get("items", [])}
    for ledger in ledgers:
        for hold in ledger["holds"]:
            if hold["order_id"] != old["id"]:
                continue
            line = lines.get(hold["line_id"])
            if not line or line.get("product_id") != ledger["product_id"]:
                raise HTTPException(409, "Liberte a reserva antes de remover ou substituir este artigo.")
            open_qty = Decimal(str(line["qty"])) - Decimal(str(line.get("received_qty", 0)))
            if hold["quantity"] > open_qty * SCALE:
                raise HTTPException(409, "Liberte a reserva correspondente antes de registar uma receção ou reduzir a quantidade.")
    return []


async def release_cancelled_stock(p, order_id, ledgers):
    """In demo, an error discards the entire request snapshot, including order edits."""
    for ledger in ledgers:
        current = ledger
        for hold in ledger["holds"]:
            if hold["order_id"] != order_id or not hold["quantity"]:
                continue
            try:
                current = await apply_stock(p.repo("inventory"), current, {
                    "request_id": "cancel-" + order_id + "-" + hold["line_id"] + "-" + str(current["version"]),
                    "kind": "release", "quantity": hold["quantity"], "actor_id": p.user_id,
                    "order_id": order_id, "line_id": hold["line_id"], "at": now_iso()
                })
            except StockConflict as ex:
                raise HTTPException(409, str(ex)) from ex
