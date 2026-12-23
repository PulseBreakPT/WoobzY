"""Stock do estabelecimento: visão geral, contagem, transferência e separação para encomendas."""
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from authz import Principal, not_found, require
from core import valid_date
from fulfil import available, fresh_or_409, ledger, lines_of, move_stock, products_of, r3, save_order, settle_items, shift_line, stamp_reception, to_milli, today
from inventory import SCALE
from routes_orders import add_event, editable_order
from uow import atomic, stock_enabled

router = APIRouter(prefix="/api")


def need_stock():
    if not stock_enabled():
        raise HTTPException(409, "O stock precisa de uma base de dados com transações. Peça ao suporte para a ativar.")


def location(p, location_id):
    row = next((x for x in p.tenant.get("locations", []) if x["id"] == location_id), None)
    if not row or (p._restricted() and p.location_ids and location_id not in p.location_ids):
        not_found("Estabelecimento")
    return row


async def take_stock(p, order, wanted=None):
    """Separa do stock o que houver para as linhas por receber. Devolve a encomenda e quantas linhas mudaram."""
    if not stock_enabled() or not order.get("location_id") or order.get("is_closed"):
        return order, 0
    items, taken = lines_of(order), 0
    catalog = await products_of(p, items)
    for item in items:
        if item.get("service") or (wanted and item["line_id"] not in wanted):
            continue
        product = catalog.get(item.get("product_id"))
        missing = r3(item["qty"] - item["received_qty"])
        qty = min(missing, (wanted or {}).get(item["line_id"], missing))
        if product:
            soft = 0
            if not product.get("components"):
                stock = await ledger(p, product["id"], order["location_id"])
                soft = next((h["quantity"] for h in stock["holds"] if (h["order_id"], h["line_id"]) == (order["id"], item["line_id"])), 0) / SCALE
            qty = min(qty, r3(await available(p, product, order["location_id"]) + soft))
        else:
            qty = 0
        if qty <= 0:
            continue
        before = item["received_qty"]
        await shift_line(p, order, item, r3(before + qty), item["delivered_qty"], from_stock=True, product=product, note="Separado do stock")
        stamp_reception(p, item, before)
        taken += 1
    if not taken:
        return order, 0
    order = await save_order(p, order, settle_items(order, items), scope=False)
    from fulfil import drop_allocations
    for item in items:
        if item["received_qty"] >= item["qty"] and not item.get("service"):
            await drop_allocations(p, order["id"], item["line_id"])
    from routes_shipments import after_reception
    await after_reception(p, order)
    return order, taken


class UseLine(BaseModel):
    line_id: str = Field(max_length=64)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)


class UseStockIn(BaseModel):
    lines: Optional[list[UseLine]] = Field(None, max_length=100)
    expected_updated_at: str


@router.post("/orders/{order_id}/use-stock")
@atomic
async def use_stock(order_id: str, body: UseStockIn, p: Principal = Depends(require("order:update"))):
    need_stock()
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    if not order.get("location_id"):
        raise HTTPException(409, "Escolha primeiro o estabelecimento da encomenda.")
    order, taken = await take_stock(p, order, {x.line_id: x.qty for x in body.lines} if body.lines else None)
    if not taken:
        raise HTTPException(409, "Não há stock disponível para os artigos em falta.")
    await add_event(p, order_id, "stock", f"{taken} artigo(s) separados do stock", origin="stock")
    return {"ok": True, "lines": taken}


@router.get("/stock")
async def overview(location_id: str = Query("", max_length=64), q: str = Query("", max_length=80),
                   view: Literal["", "low", "out", "expiring"] = "", p: Principal = Depends(require("catalog:read"))):
    need_stock()
    places = [x for x in p.tenant.get("locations", []) if not (p._restricted() and p.location_ids and x["id"] not in p.location_ids)]
    chosen = location_id or (places[0]["id"] if places else "")
    if not chosen:
        return {"location_id": "", "items": [], "counts": {}}
    location(p, chosen)
    from routes_purchasing import incoming
    coming = await incoming(p, chosen)
    stocks = {s["product_id"]: s for s in await p.repo("inventory").find({"location_id": chosen}, limit=5000, projection={"movements": 0})}
    query = {"type": {"$ne": "service"}, "components": {"$in": [None, []]}}
    if q.strip():
        query["$or"] = [{"name": {"$regex": re.escape(q.strip()), "$options": "i"}}, {"sku": {"$regex": re.escape(q.strip()), "$options": "i"}}, {"ean13": q.strip()}, {"codes": q.strip()}]
    rows, soon = [], today(p, 30)
    for product in await p.repo("products").find(query, sort=[("name", 1)], limit=5000):
        stock = stocks.get(product["id"])
        if not stock and product.get("discontinued"):
            continue
        hand, held = (stock or {}).get("on_hand", 0) / SCALE, (stock or {}).get("reserved", 0) / SCALE
        free, minimum = r3(hand - held), product.get("min_stock") or 0
        lots = sorted((stock or {}).get("lots") or [], key=lambda x: x.get("expiry") or "9999")
        rows.append({"id": product["id"], "name": product["name"], "sku": product.get("sku", ""), "unit": product.get("unit", ""),
                     "category": product.get("category", ""), "on_hand": hand, "reserved": held, "available": free, "min_stock": minimum,
                     "incoming": coming.get((product["id"], chosen), 0), "low": bool(minimum and free < minimum), "track_lots": bool(product.get("track_lots")),
                     "lots": [{**x, "quantity": x["quantity"] / SCALE} for x in lots[:10]],
                     "expiring": any(x.get("expiry") and x["expiry"] <= soon for x in lots)})
    counts = {"low": sum(r["low"] for r in rows), "out": sum(r["available"] <= 0 for r in rows), "expiring": sum(r["expiring"] for r in rows), "all": len(rows)}
    test = {"low": lambda r: r["low"], "out": lambda r: r["available"] <= 0, "expiring": lambda r: r["expiring"]}.get(view)
    return {"location_id": chosen, "items": [r for r in rows if not test or test(r)][:500], "counts": counts}


class CountLine(BaseModel):
    product_id: str = Field(max_length=64)
    counted: float = Field(ge=0, le=1_000_000, allow_inf_nan=False)
    expected: float = Field(allow_inf_nan=False)
    reason: str = Field("", max_length=200)


class CountIn(BaseModel):
    location_id: str = Field(max_length=64)
    lines: list[CountLine] = Field(min_length=1, max_length=200)
    request_id: str = Field(min_length=16, max_length=50)


@router.post("/stock/count")
@atomic
async def count(body: CountIn, p: Principal = Depends(require("catalog:write"))):
    """A contagem é do físico. Uma diferença precisa de motivo e fica no histórico."""
    need_stock()
    location(p, body.location_id)
    catalog, changed = await products_of(p, [x.model_dump() for x in body.lines]), 0
    if len({x.product_id for x in body.lines}) != len(body.lines):
        raise HTTPException(422, "Há artigos repetidos.")
    for index, line in enumerate(body.lines):
        product = catalog.get(line.product_id)
        if not product:
            not_found("Produto")
        stock = await ledger(p, line.product_id, body.location_id)
        key = f"{body.request_id}-{index}"
        if any(m["request_id"] == key for m in stock["movements"]):
            continue
        if stock["on_hand"] != to_milli(line.expected):
            raise HTTPException(409, f"{product['name']}: o stock mudou durante a contagem. Volte a contar este artigo.")
        delta = to_milli(line.counted) - stock["on_hand"]
        if not delta:
            continue
        if not line.reason.strip():
            raise HTTPException(422, f"{product['name']}: explique a diferença.")
        if -delta > stock["on_hand"] - stock["reserved"]:
            raise HTTPException(409, f"{product['name']}: há {stock['reserved'] / SCALE:g} unidades destinadas a encomendas. Resolva essas encomendas primeiro.")
        await move_stock(p, line.product_id, body.location_id, "count_in" if delta > 0 else "count_out", abs(delta), note=line.reason.strip(), request_id=key)
        changed += 1
    return {"ok": True, "changed": changed}


class TransferIn(BaseModel):
    from_id: str = Field(max_length=64)
    to_id: str = Field(max_length=64)
    lines: list[UseLine] = Field(min_length=1, max_length=100, description="line_id é o produto")
    note: str = Field("", max_length=200)
    request_id: str = Field(min_length=16, max_length=50)


@router.post("/stock/transfer")
@atomic
async def transfer(body: TransferIn, p: Principal = Depends(require("catalog:write"))):
    need_stock()
    source, target = location(p, body.from_id), location(p, body.to_id)
    if source["id"] == target["id"]:
        raise HTTPException(422, "Escolha dois estabelecimentos diferentes.")
    catalog = await products_of(p, [{"product_id": x.line_id} for x in body.lines])
    for index, line in enumerate(body.lines):
        if line.line_id not in catalog:
            not_found("Produto")
        amount = to_milli(line.qty)
        before = await ledger(p, line.line_id, source["id"])
        if any(m["request_id"] == f"{body.request_id}-o{index}" for m in before["movements"]):
            continue
        lots = sorted(before.get("lots") or [], key=lambda x: (x.get("expiry") or "9999", x["lot"]))
        await move_stock(p, line.line_id, source["id"], "transfer_out", amount, note=f"Para {target['name']}", request_id=f"{body.request_id}-o{index}")
        # Os lotes seguem com a mercadoria, pela mesma ordem em que saem.
        left, step = amount, 0
        for lot in lots:
            part = min(left, lot["quantity"])
            if part:
                await move_stock(p, line.line_id, target["id"], "transfer_in", part, note=f"De {source['name']}", lot=lot["lot"], expiry=lot.get("expiry"),
                                 request_id=f"{body.request_id}-i{index}-{step}")
                left, step = left - part, step + 1
        await move_stock(p, line.line_id, target["id"], "transfer_in", left, note=f"De {source['name']}", request_id=f"{body.request_id}-i{index}")
    return {"ok": True}


class EntryIn(BaseModel):
    location_id: str = Field(max_length=64)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)
    lot: str = Field("", max_length=60)
    expiry: Optional[str] = Field(None, max_length=10)
    note: str = Field("", max_length=200)
    request_id: str = Field(min_length=16, max_length=64)


@router.post("/stock/{product_id}/entry")
@atomic
async def entry(product_id: str, body: EntryIn, p: Principal = Depends(require("catalog:write"))):
    need_stock()
    location(p, body.location_id)
    product = await p.repo("products").find_one({"id": product_id})
    if not product:
        not_found("Produto")
    if product.get("type") == "service" or product.get("components"):
        raise HTTPException(409, "Um serviço ou conjunto não tem stock próprio.")
    if body.expiry and not valid_date(body.expiry):
        raise HTTPException(422, "Indique uma validade válida.")
    if product.get("track_lots") and not body.lot.strip():
        raise HTTPException(422, "Indique o lote.")
    await move_stock(p, product_id, body.location_id, "receive", to_milli(body.qty), lot=body.lot.strip(), expiry=body.expiry or None,
                     note=body.note.strip(), request_id=body.request_id)
    return {"ok": True}
