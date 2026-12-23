"""Planear: rutura prevista, reposição automática, comparação de fornecedores, artigos parados e percurso do dia."""
import math
import os
from typing import Literal, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from authz import Principal, forbid, not_found, require
from commercial import cents
from core import now_iso
from fulfil import parts, r3, today
from inventory import SCALE
from messages import queue_message
from operational import supplier_statistics
from planning import best_route, between, daily_use, plus, replenish, runout, supplier_score
from policy import policy, source_for, supplier_eta
from routes_orders import add_event
from routes_purchasing import PurchaseAction, PurchaseIn, act, create_purchase, incoming
from routes_shipments import ACTIVE, change_state, load_shipment, names_of, save_shipment, shipment_view, StateIn
from uow import atomic, stock_enabled

router = APIRouter(prefix="/api")
WINDOW = 60


def place_for(p, wanted):
    places = [x["id"] for x in p.tenant.get("locations", []) if not (p._restricted() and p.location_ids and x["id"] not in p.location_ids)]
    if wanted and wanted not in places:
        not_found("Estabelecimento")
    return wanted or (places[0] if places else None)


async def stock_picture(p, place, window=WINDOW):
    """Por artigo: o que há, o que vem e quanto sai por dia. Os conjuntos contam nos artigos que os formam."""
    now = today(p)
    catalog = {x["id"]: x for x in await p.repo("products").find({"type": {"$ne": "service"}}, limit=5000)}
    single = len(p.tenant.get("locations", [])) < 2
    query = {"cancellation": {"$exists": False}, "created_at": {"$gte": plus(now, -window)}, **({} if single else {"location_id": place})}
    sales, last = [], {}
    for order in await p.repo("orders").find(query, limit=20000, projection={"items": 1, "created_at": 1}):
        for item in order.get("items") or []:
            for product_id, factor in parts(catalog.get(item.get("product_id"))):
                sales.append((product_id, (item["qty"] - (item.get("returned_qty") or 0)) * factor, order["created_at"]))
                last[product_id] = max(last.get(product_id, ""), order["created_at"][:10])
    use, coming = daily_use(sales, now, window), await incoming(p, place)
    ledgers = {s["product_id"]: s for s in await p.repo("inventory").find({"location_id": place}, limit=5000, projection={"movements": 0})}
    rows = []
    for product in catalog.values():
        stock = ledgers.get(product["id"])
        if product.get("components") or (not stock and product.get("discontinued")):
            continue
        hand = (stock or {}).get("on_hand", 0) / SCALE
        rows.append({"product": product, "on_hand": hand, "available": r3(hand - (stock or {}).get("reserved", 0) / SCALE), "tracked": bool(stock),
                     "incoming": coming.get((product["id"], place), 0), "use": use.get(product["id"], 0), "last_sale": last.get(product["id"])})
    return rows


def lead_of(product, supplier):
    source = source_for(product) or {}
    return source["lead_days"] if source.get("lead_days") is not None else (supplier or {}).get("lead_days")


def need_stock():
    if not stock_enabled():
        raise HTTPException(409, "Esta previsão precisa do controlo de stock ligado.")


# Rutura prevista ---------------------------------------------------------------------------------
@router.get("/planning/runout")
async def forecast(location_id: str = Query("", max_length=64), p: Principal = Depends(require("catalog:read"))):
    need_stock()
    place, now = place_for(p, location_id), today(p)
    suppliers = {s["id"]: s for s in await p.repo("suppliers").find({}, limit=2000)}
    rows = []
    for row in await stock_picture(p, place) if place else []:
        product = row["product"]
        if row["use"] <= 0 or product.get("discontinued"):
            continue
        supplier = suppliers.get(product.get("supplier_id"))
        end, lead = runout(max(0, row["available"]), row["use"], now), lead_of(product, supplier)
        later = runout(max(0, row["available"]) + row["incoming"], row["use"], now)
        order_by = plus(now, max(0, end["days_left"] - (lead if lead is not None else 7)))
        rows.append({"id": product["id"], "name": product["name"], "sku": product.get("sku", ""), "unit": product.get("unit", ""), "available": row["available"], "incoming": row["incoming"],
                     "per_week": r3(row["use"] * 7), **end, "with_incoming_on": later["runs_out_on"] if row["incoming"] else None, "lead_days": lead, "order_by": order_by,
                     "supplier_name": (supplier or {}).get("name", ""), "level": "out" if row["available"] <= 0 else "urgent" if order_by <= now and not row["incoming"] else "soon" if end["days_left"] <= 21 else "ok"})
    return {"location_id": place, "window": WINDOW, "items": sorted(rows, key=lambda r: (r["days_left"], r["name"]))}


# Reposição ---------------------------------------------------------------------------------------
async def proposals(p, place):
    now, suppliers, groups = today(p), {s["id"]: s for s in await p.repo("suppliers").find({}, limit=2000)}, {}
    for row in await stock_picture(p, place) if place else []:
        product = row["product"]
        supplier = suppliers.get(product.get("supplier_id"))
        if product.get("discontinued") or not supplier or supplier.get("archived"):
            continue
        plan = replenish(product, row["available"], row["incoming"], row["use"], lead_of(product, supplier))
        if not plan["qty"]:
            continue
        source, size = source_for(product) or {}, product.get("pack_size") or 1
        size = size if size > 1 else 1
        qty = max(math.ceil(plan["qty"] / size), source.get("min_qty") or 0)
        cost = source["cost"] if source.get("cost") is not None else product.get("cost") or 0
        end = runout(max(0, row["available"]), row["use"], now)
        groups.setdefault(supplier["id"], []).append({
            "product_id": product["id"], "name": product["name"], "ref": source.get("ref") or product.get("sku", ""), "qty": qty, "pack": size, "cost": round(cost * size, 4),
            "available": row["available"], "incoming": row["incoming"], "per_week": r3(row["use"] * 7), "min_stock": product.get("min_stock"), "days_left": end["days_left"]})
    out = []
    for sid, lines in groups.items():
        supplier, value = suppliers[sid], sum(round(l["cost"] * l["qty"] * 100) for l in lines)
        out.append({"supplier_id": sid, "supplier_name": supplier["name"], "lines": sorted(lines, key=lambda l: (l["days_left"] is None, l["days_left"] or 0)), "value_cents": value,
                    "below_minimum_cents": max(0, (supplier.get("min_order_cents") or 0) - value), "shipping_cents": supplier.get("shipping_cents") or 0, "eta": supplier_eta(supplier, now)})
    return sorted(out, key=lambda g: min((l["days_left"] for l in g["lines"] if l["days_left"] is not None), default=9999))


@router.get("/planning/replenish")
async def replenishment(location_id: str = Query("", max_length=64), p: Principal = Depends(require("catalog:write"))):
    need_stock()
    place = place_for(p, location_id)
    drafts = await p.repo("purchases").find({"state": "draft", "automatic": True}, sort=[("created_at", -1)], limit=50)
    return {"location_id": place, "automatic": policy(p.tenant)["auto_replenish"], "items": await proposals(p, place),
            "drafts": [{"id": d["id"], "number": d["number"], "supplier_name": d["supplier_name"], "lines": len(d["lines"]), "updated_at": d["updated_at"],
                        "total_cents": sum(round((l.get("cost") or 0) * l["qty"] * 100) for l in d["lines"])} for d in drafts]}


class ApproveLine(BaseModel):
    product_id: str = Field(max_length=64)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)


class ApproveIn(BaseModel):
    supplier_id: str = Field(max_length=64)
    location_id: Optional[str] = Field(None, max_length=64)
    lines: list[ApproveLine] = Field(min_length=1, max_length=200)
    send: bool = True
    request_id: str = Field(min_length=16, max_length=64)


@router.post("/planning/replenish", status_code=201)
@atomic
async def approve(body: ApproveIn, p: Principal = Depends(require("catalog:write"))):
    """Aprovar cria a compra com os custos do servidor; a pessoa só decide quantidades."""
    need_stock()
    saved = await p.repo("purchases").find_one({"request_id": body.request_id})
    if saved:
        return {"id": saved["id"], "number": saved["number"], "state": saved["state"]}
    place = place_for(p, body.location_id)
    group = next((g for g in await proposals(p, place) if g["supplier_id"] == body.supplier_id), None)
    known = {l["product_id"]: l for l in (group or {}).get("lines", [])}
    if any(l.product_id not in known for l in body.lines):
        raise HTTPException(409, "Esta proposta mudou entretanto. Atualize a página.")
    purchase = await create_purchase(PurchaseIn(supplier_id=body.supplier_id, location_id=place, request_id=body.request_id, notes="Reposição de stock",
        lines=[{**{k: known[l.product_id][k] for k in ("product_id", "name", "ref", "cost", "pack")}, "qty": l.qty} for l in body.lines]), p)
    if body.send:
        purchase = await act(purchase["id"], PurchaseAction(action="send", expected_updated_at=purchase["updated_at"]), p)
    return {"id": purchase["id"], "number": purchase["number"], "state": purchase["state"]}


async def auto_replenish(p):
    """Corre no servidor, uma vez por dia e fornecedor: prepara o rascunho, nunca o envia."""
    if not policy(p.tenant)["auto_replenish"] or not stock_enabled():
        return 0
    made = 0
    for place in [x["id"] for x in p.tenant.get("locations", [])]:
        for group in await proposals(p, place):
            request = f"auto-{today(p)}-{group['supplier_id'][:20]}-{place[:20]}"
            if await p.repo("purchases").find_one({"$or": [{"request_id": request}, {"supplier_id": group["supplier_id"], "location_id": place, "state": "draft", "automatic": True}]}):
                continue
            row = await create_purchase(PurchaseIn(supplier_id=group["supplier_id"], location_id=place, request_id=request, notes="Proposta automática de reposição",
                                                   lines=[{k: l[k] for k in ("product_id", "name", "ref", "qty", "cost", "pack")} for l in group["lines"]]), p)
            await p.repo("purchases").update_one({"id": row["id"]}, {"$set": {"automatic": True}})
            made += 1
    return made


@router.post("/planning/replenish/run")
@atomic
async def run_now(p: Principal = Depends(require("catalog:write"))):
    need_stock()
    if not policy(p.tenant)["auto_replenish"]:
        raise HTTPException(409, "Ligue primeiro a reposição automática nas regras da empresa.")
    return {"created": await auto_replenish(p)}


# Comparar fornecedores ---------------------------------------------------------------------------
@router.get("/planning/suppliers")
async def compare(p: Principal = Depends(require("catalog:write"))):
    if p.order_scope():
        forbid("Esta comparação precisa de ver todas as encomendas.")
    suppliers = {s["id"]: s for s in await p.repo("suppliers").find({"archived": {"$ne": True}}, limit=2000)}
    orders = await p.repo("orders").find({"items.supplier_id": {"$in": list(suppliers)}}, sort=[("updated_at", -1)], limit=2000)
    stats = supplier_statistics(orders, set(suppliers), include_distribution=True, time_zone=p.tenant.get("timezone", "Europe/Lisbon"))
    counts = {sid: {"on_time": stats[sid]["sample"] - stats[sid]["late"], "sample": stats[sid]["sample"], "days": [stats[sid]["lead_median_days"]] if stats[sid]["lead_median_days"] is not None else [],
                    "claims": 0, "spent": 0, "purchases": 0} for sid in suppliers}
    for row in await p.repo("purchases").find({"supplier_id": {"$in": list(suppliers)}, "state": {"$ne": "cancelled"}}, limit=2000):
        one = counts[row["supplier_id"]]
        one["claims"] += len(row.get("claims") or [])
        one["purchases"] += 1
        one["spent"] += sum(round((l.get("cost") or 0) * l["received"] * 100) for l in row["lines"])
        arrived = (row.get("receipts") or [{}])[-1].get("at") if row["state"] == "received" else None
        if arrived and row.get("expected_on"):
            one["sample"] += 1
            one["on_time"] += arrived[:10] <= row["expected_on"]
            one["days"].append(between(row["created_at"], arrived))
    people = {}
    for sid, supplier in suppliers.items():
        one = counts[sid]
        people[sid] = {"id": sid, "name": supplier["name"], "lead_days": supplier.get("lead_days"), "real_days": round(sum(one["days"]) / len(one["days"]), 1) if one["days"] else None,
                       "on_time_pct": round(100 * one["on_time"] / one["sample"]) if one["sample"] else None, "sample": one["sample"], "claims": one["claims"], "purchases": one["purchases"],
                       "spent_cents": one["spent"], "min_order_cents": supplier.get("min_order_cents") or 0}
    products = []
    for product in await p.repo("products").find({"sources.1": {"$exists": True}, "discontinued": {"$ne": True}}, sort=[("name", 1)], limit=500):
        options = [{"supplier_id": s["supplier_id"], "name": people[s["supplier_id"]]["name"], "cost": s.get("cost"), "min_qty": s.get("min_qty"), "current": s["supplier_id"] == product.get("supplier_id"),
                    "lead_days": s["lead_days"] if s.get("lead_days") is not None else people[s["supplier_id"]]["lead_days"], "on_time_pct": people[s["supplier_id"]]["on_time_pct"]}
                   for s in product["sources"] if s["supplier_id"] in people]
        costs, leads = [o["cost"] for o in options if o["cost"]], [o["lead_days"] for o in options if o["lead_days"] is not None]
        for option in options:
            option["score"] = supplier_score(option["cost"], min(costs, default=None), option["lead_days"], min(leads, default=None), option["on_time_pct"])
        options.sort(key=lambda o: (-o["score"], o["cost"] or 1e12))
        if len(options) > 1:
            now_cost = next((o["cost"] for o in options if o["current"]), None)
            products.append({"id": product["id"], "name": product["name"], "options": options, "best_id": options[0]["supplier_id"],
                             "saving_cents": max(0, cents(now_cost) - cents(options[0]["cost"])) if now_cost and options[0]["cost"] else 0})
    return {"suppliers": sorted(people.values(), key=lambda s: (-s["purchases"], s["name"])), "products": products}


class SwitchIn(BaseModel):
    supplier_id: str = Field(max_length=64)


@router.post("/products/{product_id}/supplier")
async def switch_supplier(product_id: str, body: SwitchIn, p: Principal = Depends(require("catalog:write"))):
    product = await p.repo("products").find_one({"id": product_id})
    source = source_for(product or {}, body.supplier_id)
    if not source:
        not_found("Fornecedor deste artigo")
    changes = {"supplier_id": body.supplier_id, "updated_at": now_iso(), **({"cost": source["cost"]} if source.get("cost") is not None else {})}
    log = {"at": changes["updated_at"], "by": p.name, "field": "cost", "before": product.get("cost"), "after": changes.get("cost")}
    await p.repo("products").update_one({"id": product_id}, {"$set": changes, **({"$push": {"price_history": {"$each": [log], "$slice": -50}}} if "cost" in changes and changes["cost"] != product.get("cost") else {})})
    return {"ok": True}


# Artigos parados ---------------------------------------------------------------------------------
@router.get("/planning/idle")
async def idle(days: Literal["30", "60", "90", "180"] = "60", location_id: str = Query("", max_length=64), p: Principal = Depends(require("catalog:write"))):
    need_stock()
    place, now, rows = place_for(p, location_id), today(p), []
    for row in await stock_picture(p, place, 720) if place else []:
        product = row["product"]
        since = row["last_sale"] or str(product.get("created_at") or now)[:10]
        quiet = between(since, now)
        if row["on_hand"] <= 0 or quiet < int(days):
            continue
        rows.append({"id": product["id"], "name": product["name"], "sku": product.get("sku", ""), "category": product.get("category", ""), "on_hand": row["on_hand"], "last_sale": row["last_sale"], "quiet_days": quiet,
                     "cost_known": product.get("cost") is not None, "tied_cents": round(row["on_hand"] * (product.get("cost") or 0) * 100), "price": product.get("price") or 0})
    return {"location_id": place, "days": int(days), "items": sorted(rows, key=lambda r: (-r["tied_cents"], -r["quiet_days"])), "tied_cents": sum(r["tied_cents"] for r in rows)}


# Percurso ----------------------------------------------------------------------------------------
class RouteIn(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=60)


def origin_of(p, rows):
    places = {x["id"]: x.get("address") or "" for x in p.tenant.get("locations", [])}
    return next((places[r["location_id"]] for r in rows if places.get(r.get("location_id"))), "") or next((a for a in places.values() if a), "")


async def google_route(origin, rows):
    """Só com chave própria. A morada segue para o serviço de mapas; o nome do cliente nunca."""
    key = os.environ.get("GOOGLE_ROUTES_KEY", "").strip()
    if not key or not origin or not 2 <= len(rows) <= 25 or any(r.get("from") for r in rows):
        return None
    body = {"origin": {"address": origin}, "destination": {"address": origin}, "intermediates": [{"address": r["address"]} for r in rows], "travelMode": "DRIVE", "optimizeWaypointOrder": True}
    try:
        async with httpx.AsyncClient(timeout=12) as client:
            reply = await client.post("https://routes.googleapis.com/directions/v2:computeRoutes", json=body, headers={
                "X-Goog-Api-Key": key, "X-Goog-FieldMask": "routes.optimizedIntermediateWaypointIndex,routes.distanceMeters,routes.duration"})
            reply.raise_for_status()
        route = reply.json()["routes"][0]
        order = route["optimizedIntermediateWaypointIndex"]
        if sorted(order) != list(range(len(rows))):
            return None
        return {"ids": [rows[i]["id"] for i in order], "km": round(route["distanceMeters"] / 1000), "minutes": round(int(route["duration"].rstrip("s")) / 60)}
    except (httpx.HTTPError, KeyError, IndexError, ValueError, TypeError):
        return None


@router.post("/shipments/route")
@atomic
async def optimize(body: RouteIn, p: Principal = Depends(require("order:update"))):
    rows = []
    for shipment_id in dict.fromkeys(body.ids):
        row, _ = await load_shipment(p, shipment_id, act=True)
        if row["kind"] == "delivery" and row["state"] in ACTIVE:
            rows.append(row)
    if not rows:
        raise HTTPException(409, "Não há paragens por fazer.")
    origin = origin_of(p, rows)
    found = await google_route(origin, rows)
    ids = found["ids"] if found else best_route(rows, origin)
    for index, shipment_id in enumerate(ids, 1):
        await p.repo("shipments").update_one({"id": shipment_id}, {"$set": {"stop": index}})
    return {"ids": ids, "origin": origin, "source": "mapa" if found else "zona", "km": (found or {}).get("km"), "minutes": (found or {}).get("minutes")}


class OnMyWayIn(BaseModel):
    eta: str = Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    expected_updated_at: str


@router.post("/shipments/{shipment_id}/on-my-way")
@atomic
async def on_my_way(shipment_id: str, body: OnMyWayIn, p: Principal = Depends(require("order:update"))):
    """Regista a saída e deixa a mensagem ao cliente pronta, com a hora prevista."""
    row, order = await load_shipment(p, shipment_id, act=True)
    if row["kind"] != "delivery" or row["state"] not in ACTIVE:
        raise HTTPException(409, "Esta entrega já não está em curso.")
    if row["updated_at"] != body.expected_updated_at:
        raise HTTPException(409, "Esta entrega foi alterada entretanto. Atualize a página.")
    key = row["id"] + str(len(row["attempts"])) + body.eta
    await queue_message(p, order, "out", key, eta=body.eta)
    if row["state"] != "out":
        # O aviso com hora substitui o genérico que a mudança de estado prepararia.
        await change_state(shipment_id, StateIn(state="out", expected_updated_at=row["updated_at"]), p)
        await p.repo("messages").remove({"key": f"out:{order['id']}:{row['id']}{len(row['attempts'])}", "state": "pending"}, p.user_id)
        row, _ = await load_shipment(p, shipment_id)
    else:
        await add_event(p, order["id"], "shipment", f"{row['number']}: nova hora prevista, {body.eta}")
    row = await save_shipment(p, row, {"eta": body.eta})
    message = await p.repo("messages").find_one({"key": f"out:{order['id']}:{key}"})
    return {**shipment_view(row, await names_of(p)), "message": {k: message[k] for k in ("id", "channel", "to", "subject", "body")} if message else None}
