"""Opt-in sandbox routes. Production remains disabled until order/stock transactions are validated."""
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from authz import Principal, forbid, not_found, require
from core import now_iso
from inventory import StockConflict, apply_stock, as_quantity, empty_stock, milli
from routes_orders import load_order
from uow import atomic, stock_enabled

router = APIRouter(prefix="/api")


class MovementIn(BaseModel):
    location_id: str = Field(min_length=1, max_length=64)
    quantity: Decimal
    kind: Literal["receive", "adjust_out", "reserve", "release"]
    order_id: str | None = Field(None, min_length=1, max_length=64)
    line_id: str | None = Field(None, min_length=1, max_length=64)
    request_id: str = Field(min_length=16, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")


async def context(p, product_id, location_id, order_id, line_id):
    if not stock_enabled():
        not_found("Stock partilhado")
    location = next((x for x in p.tenant.get("locations", []) if x["id"] == location_id), None)
    if not location or (p._restricted() and p.location_ids and location_id not in p.location_ids):
        not_found("Estabelecimento")
    if len(product_id) > 64 or not await p.repo("products").find_one({"id": product_id}, projection={"id": 1}):
        not_found("Produto")
    if bool(order_id) != bool(line_id):
        raise HTTPException(422, "Indique a encomenda e a referência da linha.")
    if not order_id:
        return None, None
    order = await load_order(p, order_id)
    line = next((i for i in order.get("items", []) if i.get("line_id") == line_id and i.get("product_id") == product_id), None)
    if order.get("location_id") != location_id or line is None:
        not_found("Artigo da encomenda")
    return order, line


def view(stock, p, order, line):
    reserved = next((h["quantity"] for h in stock["holds"] if order and line
                      and h["order_id"] == order["id"] and h["line_id"] == line["line_id"]), 0)
    ready = next((h.get("ready", 0) for h in stock["holds"] if order and line
                  and h["order_id"] == order["id"] and h["line_id"] == line["line_id"]), 0)
    movements = stock["movements"] if p.can("catalog:write") else [
        m for m in stock["movements"] if order and line and m.get("order_id") == order["id"]
        and m.get("line_id") == line["line_id"]
    ]
    return {"product_id": stock["product_id"], "location_id": stock["location_id"],
            "version": stock["version"], "on_hand": as_quantity(stock["on_hand"]),
            "reserved": as_quantity(stock["reserved"]), "available": as_quantity(stock["on_hand"] - stock["reserved"]),
            "line_reserved": as_quantity(reserved), "line_ready": as_quantity(ready), "can_manage": p.can("catalog:write"),
            "can_reserve": bool(order and p.can_edit(order) and not order.get("is_closed") and not order.get("delivery_completed")),
            "can_release": bool(reserved and order and p.can_edit(order)),
            "movements": [{"kind": m["kind"], "quantity": as_quantity(m["quantity"]), "at": m["at"], "note": m.get("note", ""), "by": m.get("by", "")}
                          for m in reversed(movements[-15:])]}


@router.get("/inventory/{product_id}")
async def stock(product_id: str, location_id: str = Query(min_length=1, max_length=64),
                order_id: str | None = Query(None, max_length=64), line_id: str | None = Query(None, max_length=64),
                p: Principal = Depends(require("catalog:read"))):
    order, line = await context(p, product_id, location_id, order_id, line_id)
    base = empty_stock(product_id, location_id)
    doc = await p.repo("inventory").find_one({"product_id": product_id, "location_id": location_id})
    return view(doc or base, p, order, line)


@router.post("/inventory/{product_id}/movement")
@atomic
async def move(product_id: str, body: MovementIn, p: Principal = Depends(require("catalog:read"))):
    order, line = await context(p, product_id, body.location_id, body.order_id, body.line_id)
    is_hold = body.kind in {"reserve", "release"}
    if is_hold:
        if order is None or not p.can_edit(order):
            forbid("Só pode gerir reservas de encomendas que pode editar.")
        if body.kind == "reserve" and (order["is_closed"] or order.get("delivery_completed")):
            raise HTTPException(409, "Não pode reservar stock para uma encomenda concluída ou fechada.")
    elif order is not None or not p.can("catalog:write"):
        forbid("Só a gestão pode ajustar o stock do estabelecimento.")
    try:
        quantity = milli(body.quantity)
        event = {"request_id": body.request_id, "kind": body.kind, "quantity": quantity, "order_id": body.order_id,
                 "line_id": body.line_id, "at": now_iso(), "actor_id": p.user_id, "by": p.name}
        base = empty_stock(product_id, body.location_id)
        pending = max(0, Decimal(str(line["qty"])) - Decimal(str(line.get("received_qty", 0)))) if line else None
        doc = await apply_stock(p.repo("inventory"), base, event, line_limit=pending)
    except StockConflict as ex:
        raise HTTPException(409, str(ex)) from ex
    except ValueError as ex:
        raise HTTPException(422, str(ex)) from ex
    return view(doc, p, order, line)
