"""Compras a fornecedores: do que falta nas encomendas até à receção distribuída por elas."""
import math
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from pymongo import ReturnDocument

from authz import Principal, not_found, require
from core import db, new_id, now_iso, valid_date
from fulfil import find_line, lines_of, move_stock, products_of, r3, save_order, settle_items, shift_line, stamp_reception, to_milli, today
from inventory import SCALE
from policy import policy, source_for, supplier_eta
from routes_orders import add_event, notify
from uow import atomic, session_args, stock_enabled

router = APIRouter(prefix="/api")
OPEN = ("draft", "sent", "confirmed", "partial")
NAMES = {"draft": "Rascunho", "sent": "Enviada", "confirmed": "Confirmada", "partial": "Recebida em parte", "received": "Recebida", "cancelled": "Cancelada"}
read, write = require("catalog:read"), require("catalog:write")


def view(row, suppliers=None):
    out = {k: v for k, v in row.items() if k not in ("tenant_id", "search")}
    out["state_name"] = NAMES[row["state"]]
    out["supplier_name"] = (suppliers or {}).get(row["supplier_id"], row.get("supplier_name", ""))
    out["total_cents"] = sum(round((l.get("cost") or 0) * l["qty"] * 100) for l in row["lines"])
    return out


async def pending_by_line(p) -> dict:
    """O que já foi encomendado ao fornecedor e ainda não chegou, por linha de encomenda."""
    covered = {}
    for row in await p.repo("purchases").find({"state": {"$in": list(OPEN)}}, limit=1000):
        for line in row["lines"]:
            for part in line["allocations"]:
                key = (part["order_id"], part["line_id"])
                covered[key] = r3(covered.get(key, 0) + part["qty"] - part.get("received", 0))
    return covered


async def incoming(p, location_id=None) -> dict:
    """Unidades a chegar que não estão destinadas a nenhuma encomenda."""
    free = {}
    query = {"state": {"$in": list(OPEN)}, **({"location_id": location_id} if location_id else {})}
    for row in await p.repo("purchases").find(query, limit=1000):
        for line in row["lines"]:
            if line.get("product_id"):
                wait = line["qty"] - line["received"] - sum(a["qty"] - a.get("received", 0) for a in line["allocations"])
                free[(line["product_id"], row["location_id"])] = r3(free.get((line["product_id"], row["location_id"]), 0) + max(0, wait) * (line.get("pack") or 1))
    return free


@router.get("/purchases/needs")
async def needs(p: Principal = Depends(write)):
    """Agrupa por fornecedor o que falta nas encomendas e o que está abaixo do mínimo."""
    covered = await pending_by_line(p)
    orders = await p.repo("orders").find({"is_closed": False, "delivery_completed": {"$ne": True}}, sort=[("due_sort", 1)], limit=3000)
    items = [i for o in orders for i in o.get("items") or []]
    catalog = await products_of(p, items)
    suppliers = {s["id"]: s for s in await p.repo("suppliers").find({}, limit=2000)}
    groups = {}

    def add(supplier_id, location_id, key, base, part=None, extra=0):
        group = groups.setdefault((supplier_id or "", location_id or ""), {})
        line = group.setdefault(key, {**base, "qty": 0, "for_stock": 0, "allocations": []})
        if part:
            line["qty"] = r3(line["qty"] + part["qty"])
            line["allocations"].append(part)
        line["for_stock"] = r3(line["for_stock"] + extra)
        line["qty"] = r3(line["qty"] + extra)

    for order in orders:
        for item in lines_of(order):
            product = catalog.get(item.get("product_id"))
            if item.get("service") or (product or {}).get("components"):
                continue
            missing = r3(item["qty"] - item["received_qty"] - covered.get((order["id"], item["line_id"]), 0))
            if missing <= 0:
                continue
            supplier_id = item.get("supplier_id") or order.get("supplier_id") or (product or {}).get("supplier_id")
            source = source_for(product or {}, supplier_id) or {}
            add(supplier_id, order.get("location_id"), item.get("product_id") or "n:" + item["name"].casefold(),
                {"product_id": item.get("product_id"), "name": item["name"], "sku": item.get("sku", ""), "ref": source.get("ref", ""),
                 "cost": source.get("cost", (product or {}).get("cost")), "min_qty": source.get("min_qty")},
                {"order_id": order["id"], "line_id": item["line_id"], "number": order["number"], "qty": missing, "received": 0, "due_date": order.get("due_date")})
    packs = {key: value.get("pack_size") or 1 for key, value in catalog.items()}
    if stock_enabled():
        coming = await incoming(p)
        low = {pr["id"]: pr for pr in await p.repo("products").find({"min_stock": {"$gt": 0}, "discontinued": {"$ne": True}}, limit=2000)}
        for ledger in await p.repo("inventory").find({"product_id": {"$in": list(low)}}, limit=5000):
            product = low[ledger["product_id"]]
            packs[product["id"]] = product.get("pack_size") or 1
            free = (ledger["on_hand"] - ledger["reserved"]) / SCALE + coming.get((product["id"], ledger["location_id"]), 0)
            if free < product["min_stock"]:
                source = source_for(product) or {}
                target = product.get("target_stock") or product["min_stock"] * 2
                add(product.get("supplier_id"), ledger["location_id"], product["id"],
                    {"product_id": product["id"], "name": product["name"], "sku": product.get("sku", ""), "ref": source.get("ref", ""),
                     "cost": source.get("cost", product.get("cost")), "min_qty": source.get("min_qty")}, extra=r3(target - free))
    out = []
    for (supplier_id, location_id), lines in groups.items():
        supplier, rows = suppliers.get(supplier_id) or {}, list(lines.values())
        for line in rows:
            line["pack"] = 1
            size = packs.get(line.get("product_id"), 1)
            if size > 1 and not line["allocations"]:  # só para stock: compra-se em embalagens inteiras
                boxes = math.ceil(line["qty"] / size)
                line.update(pack=size, qty=boxes, for_stock=boxes, cost=round((line["cost"] or 0) * size, 4))
            if line.get("min_qty") and line["qty"] < line["min_qty"]:
                line["for_stock"], line["qty"] = r3(line["for_stock"] + line["min_qty"] - line["qty"]), line["min_qty"]
        value = sum(round((l["cost"] or 0) * l["qty"] * 100) for l in rows)
        minimum = supplier.get("min_order_cents") or 0
        out.append({"supplier_id": supplier_id or None, "supplier_name": supplier.get("name") or "Sem fornecedor", "location_id": location_id or None,
                    "lines": rows, "value_cents": value, "below_minimum_cents": max(0, minimum - value) if value else 0,
                    "shipping_cents": supplier.get("shipping_cents") or 0, "eta": supplier_eta(supplier, today(p)) if supplier else None})
    return {"items": sorted(out, key=lambda g: (g["supplier_id"] is None, g["supplier_name"]))}


class Allocation(BaseModel):
    order_id: str = Field(max_length=64)
    line_id: str = Field(max_length=64)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)


class PurchaseLine(BaseModel):
    product_id: Optional[str] = Field(None, max_length=64)
    name: str = Field(min_length=1, max_length=160)
    ref: str = Field("", max_length=60)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)
    cost: float = Field(0, ge=0, le=1e9, allow_inf_nan=False)
    pack: float = Field(1, gt=0, le=100_000, allow_inf_nan=False)
    allocations: list[Allocation] = Field(default_factory=list, max_length=300)


class PurchaseIn(BaseModel):
    supplier_id: str = Field(max_length=64)
    location_id: Optional[str] = Field(None, max_length=64)
    expected_on: Optional[str] = Field(None, max_length=10)
    notes: str = Field("", max_length=1000)
    lines: list[PurchaseLine] = Field(min_length=1, max_length=200)
    request_id: str = Field(min_length=16, max_length=64)


async def check_allocations(p, lines):
    covered = await pending_by_line(p)
    orders = {}
    for line in lines:
        if sum(a.qty for a in line.allocations) > line.qty + 0.0005:
            raise HTTPException(422, f"{line.name}: destinou mais unidades do que compra.")
        for part in line.allocations:
            if part.order_id not in orders:
                orders[part.order_id] = await p.repo("orders").find_one({"id": part.order_id, "is_closed": False})
            order = orders[part.order_id]
            if not order:
                raise HTTPException(409, "Uma das encomendas já foi fechada. Atualize a lista de faltas.")
            item, key = find_line(lines_of(order), part.line_id), (part.order_id, part.line_id)
            if part.qty > r3(item["qty"] - item["received_qty"] - covered.get(key, 0)) + 0.0005:
                raise HTTPException(409, f"{order['number']}: já não faltam {part.qty:g} de {item['name']}. Atualize a lista de faltas.")
            covered[key] = r3(covered.get(key, 0) + part.qty)
    return orders


@router.post("/purchases", status_code=201)
@atomic
async def create_purchase(body: PurchaseIn, p: Principal = Depends(write)):
    previous = await p.repo("purchases").find_one({"request_id": body.request_id})
    if previous:
        return view(previous)
    supplier = await p.repo("suppliers").find_one({"id": body.supplier_id})
    if not supplier:
        not_found("Fornecedor")
    if body.expected_on and not valid_date(body.expected_on):
        raise HTTPException(422, "Indique uma data válida.")
    if body.location_id and not any(x["id"] == body.location_id for x in p.tenant.get("locations", [])):
        not_found("Estabelecimento")
    catalog = await products_of(p, [x.model_dump() for x in body.lines])
    if any(x.product_id and x.product_id not in catalog for x in body.lines):
        not_found("Produto")
    if any(x.pack != 1 and x.allocations for x in body.lines):
        raise HTTPException(422, "Compre à unidade o que se destina a encomendas.")
    orders = await check_allocations(p, body.lines)
    counter = await db.tenants.find_one_and_update({"id": p.tenant_id}, {"$inc": {"purchase_seq": 1}}, return_document=ReturnDocument.AFTER, **session_args())
    now = now_iso()
    row = {"id": new_id(), "number": f"COM-{counter['purchase_seq']:04d}", "supplier_id": supplier["id"], "supplier_name": supplier["name"],
           "location_id": body.location_id, "state": "draft", "expected_on": body.expected_on or supplier_eta(supplier, today(p)),
           "notes": body.notes.strip(), "request_id": body.request_id, "receipts": [], "claims": [], "created_by": p.user_id, "created_by_name": p.name,
           "created_at": now, "updated_at": now, "history": [{"at": now, "by": p.name, "text": "Compra criada"}],
           "lines": [{"id": new_id(), **x.model_dump(exclude={"allocations"}), "received": 0, "damaged": 0,
                      "allocations": [{**a.model_dump(), "number": orders[a.order_id]["number"], "received": 0} for a in x.allocations]} for x in body.lines]}
    await p.repo("purchases").insert(row)
    return view(row)


async def load(p, purchase_id):
    row = await p.repo("purchases").find_one({"id": purchase_id})
    if not row:
        not_found("Compra")
    return row


async def save(p, row, changes, text):
    now = now_iso()
    changes = {**changes, "updated_at": now, "history": [*row.get("history", []), {"at": now, "by": p.name, "text": text}][-100:]}
    result = await p.repo("purchases").update_one({"id": row["id"], "updated_at": row["updated_at"]}, {"$set": changes})
    if not result.matched_count:
        raise HTTPException(409, "A compra foi alterada entretanto. Atualize a página.")
    return {**row, **changes}


@router.get("/purchases")
async def list_purchases(state: Literal["", "open", "draft", "sent", "confirmed", "partial", "received", "cancelled", "claims"] = "open",
                         supplier: str = Query("", max_length=64), q: str = Query("", max_length=60), p: Principal = Depends(read)):
    query = {"open": {"state": {"$in": list(OPEN)}}, "": {}, "claims": {"claims": {"$elemMatch": {"state": "open"}}}}.get(state, {"state": state})
    if supplier:
        query = {**query, "supplier_id": supplier}
    if q.strip():
        pattern = {"$regex": re.escape(q.strip()), "$options": "i"}
        query = {**query, "$or": [{"number": pattern}, {"supplier_name": pattern}, {"lines.name": pattern}]}
    rows = await p.repo("purchases").find(query, sort=[("created_at", -1)], limit=200)
    now = today(p)
    late = await p.repo("purchases").count({"state": {"$in": ["sent", "confirmed", "partial"]}, "expected_on": {"$lt": now, "$ne": None}})
    return {"items": [hide_cost(p, view(r)) for r in rows], "late": late, "today": now}


def hide_cost(p, row):
    if not p.can("catalog:write"):
        row.pop("total_cents", None)
        for line in row["lines"]:
            line.pop("cost", None)
    return row


@router.get("/purchases/{purchase_id}")
async def get_purchase(purchase_id: str, p: Principal = Depends(read)):
    return hide_cost(p, view(await load(p, purchase_id)))


async def spread_date(p, row, expected_on):
    """A nova data chega às encomendas que dependem desta compra."""
    late = 0
    for order_id in {a["order_id"] for l in row["lines"] for a in l["allocations"] if a["qty"] > a.get("received", 0)}:
        order = await p.repo("orders").find_one({"id": order_id, "is_closed": False})
        if not order:
            continue
        wanted = {a["line_id"] for l in row["lines"] for a in l["allocations"] if a["order_id"] == order_id}
        items, changed = lines_of(order), False
        for item in items:
            if item["line_id"] in wanted and item.get("supplier_due") != expected_on:
                item.update(supplier_due=expected_on, supplier_id=row["supplier_id"], supplier_name=row["supplier_name"])
                changed = True
        if not changed:
            continue
        order = await save_order(p, order, {"items": items}, scope=False)
        behind = bool(order.get("due_date") and expected_on > order["due_date"])
        late += behind
        text = f"{row['number']}: chega a {'/'.join(reversed(expected_on.split('-')))}" + (", depois do prazo do cliente" if behind else "")
        await add_event(p, order_id, "supplier", text, origin="purchase")
        if behind:
            await notify(p, {order.get("assignee_id")}, "deadlines", f"{order['number']}: o fornecedor só entrega depois do prazo", order)
    return late


class PurchaseAction(BaseModel):
    action: Literal["send", "confirm", "reschedule", "cancel"]
    expected_on: Optional[str] = Field(None, max_length=10)
    reason: str = Field("", max_length=300)
    expected_updated_at: str


@router.post("/purchases/{purchase_id}/action")
@atomic
async def act(purchase_id: str, body: PurchaseAction, p: Principal = Depends(write)):
    row = await load(p, purchase_id)
    if row["updated_at"] != body.expected_updated_at:
        raise HTTPException(409, "A compra foi alterada entretanto. Atualize a página.")
    allowed = {"send": ("draft",), "confirm": ("draft", "sent"), "reschedule": ("draft", "sent", "confirmed", "partial"), "cancel": OPEN}[body.action]
    if row["state"] not in allowed:
        raise HTTPException(409, "Este passo não é possível no estado atual da compra.")
    if body.expected_on and not valid_date(body.expected_on):
        raise HTTPException(422, "Indique uma data válida.")
    if body.action == "cancel":
        if not body.reason.strip():
            raise HTTPException(422, "Indique o motivo.")
        lines = [{**l, "allocations": [{**a, "qty": a.get("received", 0)} for a in l["allocations"] if a.get("received")]} for l in row["lines"]]
        partial = any(l["received"] for l in lines)
        row = await save(p, row, {"state": "received" if partial else "cancelled", "lines": lines, "cancel_reason": body.reason.strip()},
                         ("Resto cancelado: " if partial else "Cancelada: ") + body.reason.strip())
        return view(row)
    if body.action == "reschedule" and not body.expected_on:
        raise HTTPException(422, "Indique a nova data.")
    when = body.expected_on or row.get("expected_on")
    state = {"send": "sent", "confirm": "confirmed"}.get(body.action, row["state"])
    late = await spread_date(p, row, when) if when else 0
    text = {"send": "Enviada ao fornecedor", "confirm": "Confirmada pelo fornecedor", "reschedule": "Nova data"}[body.action]
    row = await save(p, row, {"state": state, "expected_on": when}, text + (f" · {'/'.join(reversed(when.split('-')))}" if when else ""))
    return {**view(row), "late_orders": late}


class ReceiveLine(BaseModel):
    id: str = Field(max_length=64)
    qty: float = Field(0, ge=0, le=1_000_000, allow_inf_nan=False)
    damaged: float = Field(0, ge=0, le=1_000_000, allow_inf_nan=False)
    wrong: float = Field(0, ge=0, le=1_000_000, allow_inf_nan=False)
    cost: Optional[float] = Field(None, ge=0, le=1e9, allow_inf_nan=False)
    lot: str = Field("", max_length=60)
    expiry: Optional[str] = Field(None, max_length=10)


class ReceiveIn(BaseModel):
    lines: list[ReceiveLine] = Field(min_length=1, max_length=200)
    note: str = Field("", max_length=300)
    finish: bool = False
    request_id: str = Field(min_length=16, max_length=64)
    expected_updated_at: str


@router.post("/purchases/{purchase_id}/receive")
@atomic
async def receive(purchase_id: str, body: ReceiveIn, p: Principal = Depends(write)):
    """Primeiro as encomendas com prazo mais próximo; o que sobra fica em stock."""
    row = await load(p, purchase_id)
    if any(r["request_id"] == body.request_id for r in row["receipts"]):
        return {**view(row), "alerts": []}
    if row["updated_at"] != body.expected_updated_at or row["state"] not in ("sent", "confirmed", "partial"):
        raise HTTPException(409, "Marque a compra como enviada antes de a receber, ou atualize a página.")
    entries = {x.id: x for x in body.lines}
    if len(entries) != len(body.lines) or not set(entries) <= {x["id"] for x in row["lines"]} or not any(x.qty or x.damaged or x.wrong for x in body.lines):
        raise HTTPException(422, "Indique as quantidades recebidas.")
    lines = [dict(x) for x in row["lines"]]
    catalog = await products_of(p, lines)
    plans, claims, alerts, surplus, receipt = {}, list(row["claims"]), [], 0, []
    ids = {a["order_id"] for x in lines for a in x["allocations"]}
    orders = {o["id"]: o for o in await p.repo("orders").find({"id": {"$in": list(ids)}}, limit=1000)}
    for line in lines:
        got = entries.get(line["id"])
        if not got:
            continue
        if got.expiry and not valid_date(got.expiry):
            raise HTTPException(422, f"{line['name']}: a validade não é uma data válida.")
        product = catalog.get(line.get("product_id"))
        if got.qty and product and product.get("track_lots") and not got.lot.strip():
            raise HTTPException(422, f"{line['name']}: indique o lote.")
        line["received"], line["damaged"] = r3(line["received"] + got.qty), r3(line.get("damaged", 0) + got.damaged)
        left = got.qty
        line["allocations"] = [dict(a) for a in line["allocations"]]
        for part in sorted(line["allocations"], key=lambda a: (orders.get(a["order_id"]) or {}).get("due_sort") or "9999"):
            order = orders.get(part["order_id"])
            give = min(left, r3(part["qty"] - part.get("received", 0)))
            if not order or order.get("is_closed") or give <= 0:
                continue
            part["received"] = r3(part.get("received", 0) + give)
            left = r3(left - give)
            plans.setdefault(order["id"], []).append((part["line_id"], give, got))
        if left:
            surplus += left
            if product and row.get("location_id") and stock_enabled() and not product.get("no_stock"):
                await move_stock(p, product["id"], row["location_id"], "receive", to_milli(left * (line.get("pack") or 1)),
                                 note=row["number"], lot=got.lot.strip(), expiry=got.expiry)
        for kind, qty in (("damaged", got.damaged), ("wrong", got.wrong), ("surplus", max(0, r3(line["received"] - line["qty"])) if got.qty else 0)):
            if qty:
                claims.append({"id": new_id(), "line_id": line["id"], "name": line["name"], "kind": kind, "qty": qty, "state": "open",
                               "at": now_iso(), "by": p.name, "note": body.note.strip()})
        if body.finish and line["received"] < line["qty"]:
            claims.append({"id": new_id(), "line_id": line["id"], "name": line["name"], "kind": "short", "qty": r3(line["qty"] - line["received"]),
                           "state": "open", "at": now_iso(), "by": p.name, "note": body.note.strip()})
        if got.cost is not None:
            before = line.get("cost") or 0
            if before and got.cost > before * (1 + policy(p.tenant)["cost_alert_pct"] / 100):
                alerts.append(f"{line['name']}: o custo subiu {round((got.cost / before - 1) * 100)}%.")
            line["cost"] = got.cost
            if product:
                await store_cost(p, product, row["supplier_id"], round(got.cost / (line.get("pack") or 1), 4))
        receipt.append({"id": line["id"], "name": line["name"], "qty": got.qty, "damaged": got.damaged, "wrong": got.wrong})
    for order_id, moves in plans.items():
        order, items = orders[order_id], lines_of(orders[order_id])
        for line_id, qty, got in moves:
            item = find_line(items, line_id)
            before = item["received_qty"]
            extra = max(0, r3(before + qty - item["qty"]))
            await shift_line(p, order, item, r3(before + qty - extra), item["delivered_qty"], product=catalog.get(item.get("product_id")),
                             note=row["number"], lot=got.lot.strip() or None, expiry=got.expiry)
            if extra and item.get("product_id") and order.get("location_id") and stock_enabled():
                await move_stock(p, item["product_id"], order["location_id"], "receive", to_milli(extra), note=row["number"])
            stamp_reception(p, item, before)
        order = await save_order(p, order, settle_items(order, items), scope=False)
        await add_event(p, order_id, "progress", f"{row['number']}: " + ", ".join(f"{q:g} × {find_line(items, i)['name']}" for i, q, _ in moves) + " recebidas", origin="purchase_receipt")
        from routes_shipments import after_reception
        await after_reception(p, order)
    whole = all(x["received"] >= x["qty"] for x in lines)
    if body.finish and not whole:
        for line in lines:
            line["allocations"] = [{**a, "qty": a.get("received", 0)} for a in line["allocations"] if a.get("received")]
    row = await save(p, row, {"lines": lines, "claims": claims, "state": "received" if whole or body.finish else "partial",
                              "receipts": [*row["receipts"], {"id": new_id(), "request_id": body.request_id, "at": now_iso(), "by": p.name,
                                                              "note": body.note.strip(), "lines": receipt}]},
                     f"Receção registada: {len(plans)} encomenda(s) servida(s)" + (f", {surplus:g} para stock" if surplus else ""))
    return {**view(row), "alerts": alerts, "served": len(plans)}


async def store_cost(p, product, supplier_id, cost):
    sources = [dict(s) for s in product.get("sources") or []]
    source = next((s for s in sources if s["supplier_id"] == supplier_id), None)
    if source:
        source["cost"] = cost
    else:
        sources.append({"supplier_id": supplier_id, "cost": cost, "ref": "", "min_qty": None, "lead_days": None})
    changes = {"sources": sources, "updated_at": now_iso()}
    if product.get("supplier_id") in (None, supplier_id):
        changes["cost"] = cost
    history = {"at": now_iso(), "by": p.name, "field": "cost", "before": product.get("cost"), "after": cost}
    if product.get("cost") != cost:
        await p.repo("products").update_one({"id": product["id"]}, {"$set": changes, "$push": {"price_history": {"$each": [history], "$slice": -50}}})
    else:
        await p.repo("products").update_one({"id": product["id"]}, {"$set": changes})
    product.update(changes)


class ClaimIn(BaseModel):
    outcome: Literal["credit", "replacement", "kept", "dismissed"]
    credit_cents: int = Field(0, ge=0, le=1_000_000_000)
    note: str = Field("", max_length=300)
    expected_updated_at: str


@router.post("/purchases/{purchase_id}/claims/{claim_id}")
@atomic
async def resolve_claim(purchase_id: str, claim_id: str, body: ClaimIn, p: Principal = Depends(write)):
    row = await load(p, purchase_id)
    if row["updated_at"] != body.expected_updated_at:
        raise HTTPException(409, "A compra foi alterada entretanto. Atualize a página.")
    claims = [dict(c) for c in row["claims"]]
    claim = next((c for c in claims if c["id"] == claim_id and c["state"] == "open"), None)
    if not claim:
        not_found("Reclamação")
    if body.outcome == "credit" and not body.credit_cents:
        raise HTTPException(422, "Indique o valor do crédito.")
    claim.update(state="closed", outcome=body.outcome, credit_cents=body.credit_cents, resolution=body.note.strip(), closed_at=now_iso(), closed_by=p.name)
    changes = {"claims": claims}
    if body.outcome == "replacement" and row["state"] == "received":
        changes["state"] = "partial"  # volta a aceitar receções: a substituição ainda vai chegar
    text = {"credit": "crédito do fornecedor", "replacement": "substituição a caminho", "kept": "ficámos com o artigo", "dismissed": "sem seguimento"}[body.outcome]
    return view(await save(p, row, changes, f"Reclamação de {claim['name']}: {text}"))
