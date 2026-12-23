"""O que chega antes da encomenda: pedidos por telefone, email ou WhatsApp, lista de espera e fotografias de referência."""
import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from pymongo import ReturnDocument

from authz import Principal, not_found, require, tenant_members
from core import db, new_id, now_iso, valid_date
from fulfil import available, r3, today
from intake import read_text
from uow import atomic, session_args, stock_enabled

router = APIRouter(prefix="/api")
Channel = Literal["phone", "email", "whatsapp", "counter", "other"]
IMAGE = re.compile(r"data:image/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+")
PHOTO_LIMIT = 90_000


def image(value):
    if not IMAGE.fullmatch(value or ""):
        raise HTTPException(422, "A imagem não é válida. Use JPEG, PNG ou WebP.")
    return value


async def person(p, customer_id, name, phone, email):
    customer = await p.repo("customers").find_one({"id": customer_id}) if customer_id else None
    if customer_id and not customer:
        not_found("Cliente")
    customer = customer or {}
    result = {"customer_id": customer.get("id"), "name": name.strip() or customer.get("name", ""),
              "phone": phone.strip() or customer.get("phone", ""), "email": email.strip() or customer.get("email", "")}
    if not result["name"]:
        raise HTTPException(422, "Escolha o cliente ou escreva o nome de quem pediu.")
    return result


# Caixa de pedidos --------------------------------------------------------------------------------------------
class RequestIn(BaseModel):
    channel: Channel = "phone"
    customer_id: Optional[str] = Field(None, max_length=64)
    name: str = Field("", max_length=120)
    phone: str = Field("", max_length=32)
    email: str = Field("", max_length=120)
    text: str = Field(min_length=1, max_length=4000)
    assignee_id: Optional[str] = Field(None, max_length=64)
    reply_by: Optional[str] = Field(None, max_length=10)
    request_id: Optional[str] = Field(None, min_length=16, max_length=64)
    expected_updated_at: Optional[str] = Field(None, max_length=64)


OPEN = ["new", "waiting"]


async def request_fields(p, body):
    if not body.text.strip():
        raise HTTPException(422, "Escreva o que o cliente pediu.")
    if body.reply_by and not valid_date(body.reply_by):
        raise HTTPException(422, "Indique uma data de resposta válida.")
    owner = body.assignee_id or p.user_id
    if not any(m["user_id"] == owner for m in await tenant_members(p.tenant_id)):
        not_found("Responsável")
    who = await person(p, body.customer_id, body.name, body.phone, body.email)
    return {**who, "channel": body.channel, "text": body.text.strip(), "assignee_id": owner, "reply_by": body.reply_by or today(p)}


async def show_requests(p, rows):
    names, now = {m["user_id"]: m["name"] for m in await tenant_members(p.tenant_id)}, today(p)
    return [{**{k: v for k, v in r.items() if k not in ("tenant_id", "created_by", "request_id")}, "assignee_name": names.get(r.get("assignee_id"), ""),
             "late": r["state"] == "new" and r["reply_by"] < now} for r in rows]


@router.get("/requests")
async def list_requests(state: Literal["open", "closed"] = "open", mine: bool = False, p: Principal = Depends(require("order:read"))):
    base = {"assignee_id": p.user_id} if mine else {}
    query = {**base, "state": {"$in": OPEN if state == "open" else ["done", "dropped"]}}
    rows = await p.repo("requests").find(query, sort=[("reply_by", 1), ("created_at", 1)] if state == "open" else [("updated_at", -1)], limit=300)
    rows = await show_requests(p, sorted(rows, key=lambda r: r["state"] == "waiting") if state == "open" else rows)
    return {"items": rows, "open": await p.repo("requests").count({"state": {"$in": OPEN}}), "late": sum(r["late"] for r in rows)}


@router.post("/requests", status_code=201)
@atomic
async def create_request(body: RequestIn, p: Principal = Depends(require("order:create"))):
    if body.request_id:
        previous = await p.repo("requests").find_one({"request_id": body.request_id, "created_by": p.user_id})
        if previous:
            return (await show_requests(p, [previous]))[0]
    fields = await request_fields(p, body)
    counter = await db.tenants.find_one_and_update({"id": p.tenant_id}, {"$inc": {"request_seq": 1}}, return_document=ReturnDocument.AFTER, **session_args())
    now = now_iso()
    row = {"id": new_id(), "number": f"PED-{counter['request_seq']:04d}", **fields, "state": "new", "created_at": now, "updated_at": now, "created_by": p.user_id,
           "request_id": body.request_id, "history": [{"at": now, "by": p.name, "text": "Pedido registado"}]}
    await p.repo("requests").insert(row)
    if fields["assignee_id"] != p.user_id:
        from routes_orders import notify
        await notify(p, {fields["assignee_id"]}, "assigned", f"{p.name} passou-lhe o pedido {row['number']} de {row['name']}", {"id": None})
    return (await show_requests(p, [row]))[0]


async def change_request(p, request_id, expected, changes, text):
    row = await p.repo("requests").find_one({"id": request_id})
    if not row:
        not_found("Pedido")
    if row["updated_at"] != expected:
        raise HTTPException(409, "Este pedido foi alterado entretanto. Atualize a página.")
    changes = {**changes, "updated_at": now_iso()}
    await p.repo("requests").update_one({"id": request_id, "updated_at": expected}, {"$set": changes, "$push": {"history": {
        "$each": [{"at": changes["updated_at"], "by": p.name, "text": text}], "$slice": -40}}})
    return (await show_requests(p, [{**row, **changes}]))[0]


@router.put("/requests/{request_id}")
@atomic
async def update_request(request_id: str, body: RequestIn, p: Principal = Depends(require("order:update"))):
    return await change_request(p, request_id, body.expected_updated_at, await request_fields(p, body), "Dados alterados")


class RequestAction(BaseModel):
    action: Literal["answered", "reopen", "drop"]
    note: str = Field("", max_length=600)
    reply_by: Optional[str] = Field(None, max_length=10)
    expected_updated_at: str


@router.post("/requests/{request_id}/action")
@atomic
async def act_request(request_id: str, body: RequestAction, p: Principal = Depends(require("order:update"))):
    note = body.note.strip()
    if body.action == "drop" and not note:
        raise HTTPException(422, "Diga porque é que o pedido não avança.")
    if body.reply_by and not valid_date(body.reply_by):
        raise HTTPException(422, "Indique uma data válida.")
    state, text = {"answered": ("waiting", "Respondido ao cliente"), "reopen": ("new", "Voltou à lista"), "drop": ("dropped", "Não avançou")}[body.action]
    changes = {"state": state, **({"reply_by": body.reply_by or today(p)} if body.reply_by or body.action == "reopen" else {}), **({"drop_reason": note} if body.action == "drop" else {})}
    return await change_request(p, request_id, body.expected_updated_at, changes, " · ".join(filter(None, [text, note])))


class ReadIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    customer_id: Optional[str] = Field(None, max_length=64)


@router.post("/requests/read")
async def read_request(body: ReadIn, p: Principal = Depends(require("order:create"))):
    products = await p.repo("products").find({"discontinued": {"$ne": True}}, projection={"id": 1, "name": 1, "sku": 1, "ean13": 1, "codes": 1, "price": 1}, limit=5000)
    habits = set()
    if body.customer_id:
        for order in await p.repo("orders").find({"$and": [p.order_scope(), {"customer_id": body.customer_id}]}, projection={"items.product_id": 1}, limit=200, sort=[("created_at", -1)]):
            habits |= {i.get("product_id") for i in order.get("items") or []}
    return read_text(body.text, products, today(p), habits)


async def settle_origin(p, origin, kind, record):
    """A encomenda ou o orçamento feito a partir de um pedido fecha-o no mesmo passo."""
    if not origin:
        return
    now, name = now_iso(), "requests" if origin.kind == "request" else "waitlist"
    changes = {"state": "done", "updated_at": now, f"{kind}_id": record["id"], "result": record["number"]}
    push = {"$push": {"history": {"at": now, "by": p.name, "text": f"Passou a {record['number']}"}}} if name == "requests" else {}
    result = await p.repo(name).update_one({"id": origin.id, "state": {"$nin": ["done", "dropped", "cancelled"]}}, {"$set": changes, **push})
    if not result.matched_count:
        raise HTTPException(409, "Este pedido já foi tratado por outra pessoa. Atualize a página.")


# Lista de espera ---------------------------------------------------------------------------------------------
class WaitIn(BaseModel):
    product_id: str = Field(min_length=1, max_length=64)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)
    customer_id: Optional[str] = Field(None, max_length=64)
    name: str = Field("", max_length=120)
    phone: str = Field("", max_length=32)
    email: str = Field("", max_length=120)
    note: str = Field("", max_length=300)


def share_out(rows, free):
    """Serve por ordem de chegada; quem já foi avisado tem a sua parte guardada. Quem não cabe não passa à frente de ninguém."""
    left, out = dict(free), []
    for row in sorted(rows, key=lambda r: (r["state"] != "notified", r["created_at"], r["id"])):
        have = left.get(row["product_id"], 0)
        ready = have >= row["qty"]
        left[row["product_id"]] = r3(have - row["qty"]) if ready else 0 if row["state"] == "waiting" else have
        out.append({**row, "ready": ready})
    return out


async def waiting_rows(p):
    rows = await p.repo("waitlist").find({"state": {"$in": ["waiting", "notified"]}}, sort=[("created_at", 1)], limit=500)
    products = {x["id"]: x for x in await p.repo("products").find({"id": {"$in": list({r["product_id"] for r in rows})}}, limit=500)}
    free = {}
    if stock_enabled():
        for pid, product in products.items():
            free[pid] = r3(sum([max(0, await available(p, product, place["id"])) for place in p.tenant.get("locations", [])]))
    place, out = {}, []
    for row in share_out(rows, free):
        place[row["product_id"]] = place.get(row["product_id"], 0) + 1
        out.append({**{k: v for k, v in row.items() if k != "tenant_id"}, "product_name": products.get(row["product_id"], {}).get("name", row["product_name"]),
                    "place": place[row["product_id"]], "in_stock": free.get(row["product_id"])})
    return sorted(out, key=lambda r: (not (r["ready"] and r["state"] == "waiting"), r["created_at"]))


@router.get("/waitlist")
async def list_waiting(p: Principal = Depends(require("order:read"))):
    rows = await waiting_rows(p)
    return {"items": rows, "ready": sum(r["ready"] and r["state"] == "waiting" for r in rows)}


@router.post("/waitlist", status_code=201)
@atomic
async def join_waitlist(body: WaitIn, p: Principal = Depends(require("order:create"))):
    product = await p.repo("products").find_one({"id": body.product_id, "discontinued": {"$ne": True}})
    if not product:
        not_found("Artigo")
    who = await person(p, body.customer_id, body.name, body.phone, body.email)
    if not (who["phone"] or who["email"]):
        raise HTTPException(422, "Indique o telemóvel ou o email para poder avisar.")
    if who["customer_id"] and await p.repo("waitlist").count({"product_id": product["id"], "customer_id": who["customer_id"], "state": {"$in": ["waiting", "notified"]}}):
        raise HTTPException(409, "Este cliente já está à espera deste artigo.")
    now = now_iso()
    row = {"id": new_id(), "product_id": product["id"], "product_name": product["name"], "qty": r3(body.qty), **who, "note": body.note.strip(),
           "state": "waiting", "created_at": now, "updated_at": now, "by": p.name}
    await p.repo("waitlist").insert(row)
    return {"id": row["id"]}


class WaitAction(BaseModel):
    action: Literal["notified", "waiting", "cancelled"]


@router.post("/waitlist/{wait_id}")
@atomic
async def act_waitlist(wait_id: str, body: WaitAction, p: Principal = Depends(require("order:update"))):
    row = next((r for r in await waiting_rows(p) if r["id"] == wait_id), None)
    if not row:
        raise HTTPException(409, "Este cliente já não está na lista de espera.")
    await p.repo("waitlist").update_one({"id": wait_id}, {"$set": {"state": body.action, "updated_at": now_iso(),
                                                                "notified_at": now_iso() if body.action == "notified" else row.get("notified_at")}})
    return {"ok": True}


# Fotografias de referência -------------------------------------------------------------------------------------
class PhotoIn(BaseModel):
    image: str = Field(max_length=PHOTO_LIMIT)
    line_id: Optional[str] = Field(None, max_length=64)
    caption: str = Field("", max_length=120)


@router.get("/orders/{order_id}/photos")
async def order_photos(order_id: str, p: Principal = Depends(require("order:read"))):
    from routes_orders import load_order
    await load_order(p, order_id)
    return {"items": [{k: r.get(k) for k in ("id", "line_id", "caption", "image", "at", "by")} for r in await p.repo("photos").find({"order_id": order_id}, sort=[("at", 1)], limit=20)]}


@router.post("/orders/{order_id}/photos", status_code=201)
@atomic
async def add_photo(order_id: str, body: PhotoIn, p: Principal = Depends(require("order:update"))):
    from routes_orders import add_event, editable_order
    order = await editable_order(p, order_id)
    if body.line_id and not any(i.get("line_id") == body.line_id for i in order.get("items") or []):
        not_found("Artigo")
    if await p.repo("photos").count({"order_id": order_id}) >= 12:
        raise HTTPException(409, "Cada encomenda guarda até 12 fotografias. Retire uma antes de juntar outra.")
    row = {"id": new_id(), "order_id": order_id, "line_id": body.line_id, "caption": body.caption.strip(), "image": image(body.image), "at": now_iso(), "by": p.name}
    await p.repo("photos").insert(row)
    await add_event(p, order_id, "photo", "Fotografia de referência adicionada" + (f": {row['caption']}" if row["caption"] else ""))
    return {"id": row["id"]}


@router.delete("/orders/{order_id}/photos/{photo_id}")
@atomic
async def remove_photo(order_id: str, photo_id: str, p: Principal = Depends(require("order:update"))):
    from routes_orders import editable_order
    await editable_order(p, order_id)
    if not await p.repo("photos").find_one({"id": photo_id, "order_id": order_id}, projection={"id": 1}):
        not_found("Fotografia")
    await p.repo("photos").update_one({"id": photo_id}, {"$set": {"image": ""}})  # não fica uma cópia da imagem apagada
    await p.repo("photos").remove({"id": photo_id}, p.user_id)
    return {"ok": True}
