"""Planear: quanto dura o stock (para responder a perguntas) e o percurso do dia."""
import os

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from authz import Principal, not_found, require
from fulfil import parts, r3, today
from inventory import SCALE
from messages import queue_message
from planning import best_route, daily_use, plus
from routes_orders import add_event
from routes_purchasing import incoming
from routes_shipments import ACTIVE, change_state, load_shipment, names_of, save_shipment, shipment_view, StateIn
from uow import atomic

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
