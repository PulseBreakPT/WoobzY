"""Commercial workflows. Every company record uses an authenticated tenant scope."""
import os
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from pymongo import ReturnDocument

from authz import Principal, require, current_user, current_principal, forbid, not_found, env_name, in_env
from core import db, day, new_id, now_iso, fold, valid_date
from commercial import payment_balance, payment_summary
from routes_orders import OrderIn, order_fields, decorate, load_order, editable_order, add_event, _create_order, _search
from commercial_pdf import make_pdf

from contact_search import order_search_parts

from fulfil import add_credit
from policy import euro, limit
from automation import run_automations
from uow import atomic

router = APIRouter(prefix="/api")


class LocationIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    address: str = Field("", max_length=200)


@router.post("/locations", status_code=201)
async def add_location(body: LocationIn, p: Principal = Depends(require("settings:manage"))):
    name = body.name.strip()
    if not name:
        raise HTTPException(422, "Indique o nome.")
    location = {"id": new_id(), "name": name, "address": body.address.strip()}
    result = await db.tenants.update_one({"id": p.tenant_id, "locations.name": {"$ne": name}}, {"$push": {"locations": location}})
    if not result.matched_count:
        raise HTTPException(409, "Já existe um estabelecimento com este nome.")
    return location


class MovementIn(BaseModel):
    kind: Literal["payment", "refund"]
    purpose: Literal["standard", "deposit"] = "standard"
    amount_cents: int = Field(gt=0, le=1_000_000_000_000)
    method: Literal["cash", "card", "transfer", "mbway", "multibanco", "other", "credit"]
    reference: str = Field("", max_length=120)
    request_id: str = Field(min_length=16, max_length=64)
    expected_updated_at: str


@router.post("/orders/{order_id}/payments")
@atomic
async def payment(order_id: str, body: MovementIn, p: Principal = Depends(require("payment:manage"))):
    order = await editable_order(p, order_id)
    previous = next((m for m in order.get("payment_movements", []) if m["id"] == body.request_id), None)
    if previous:
        if any(previous[k] != getattr(body, k) for k in ("kind", "amount_cents", "method")) or previous["reference"] != body.reference.strip() or previous.get("purpose", "standard") != body.purpose:
            raise HTTPException(409, "Este identificador já foi utilizado para outro movimento.")
        return payment_summary(order)
    # A full refund can zero the balance, but does not erase the first payment.
    if body.purpose == "deposit" and (body.kind != "payment" or order.get("is_closed") or order.get("paid_cents", 0)
            or order.get("payment_movements") or body.amount_cents >= payment_summary(order)["outstanding_cents"]):
        raise HTTPException(422, "O sinal tem de ser o primeiro pagamento parcial de uma encomenda em aberto.")
    if order.get("cancellation"):
        raise HTTPException(409, "Não pode registar movimentos numa encomenda cancelada.")
    if body.expected_updated_at != order.get("updated_at"):
        raise HTTPException(409, "A encomenda mudou. Atualize antes de registar o movimento.")
    if len(order.get("payment_movements", [])) >= 500:
        raise HTTPException(409, "Limite de movimentos atingido; contacte o suporte.")
    try:
        paid = payment_balance(order["total"], order.get("paid_cents", 0), body.amount_cents, body.kind, order.get("returned_cents", 0))
        if body.kind == "refund" and (ceiling := limit(p, "refund_cents")) is not None and body.amount_cents > ceiling:
            raise ValueError(f"O seu limite para reembolsar é {euro(ceiling)}. Peça a um gestor.")
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    if body.method == "credit":
        await add_credit(p, order.get("customer_id"), body.amount_cents * (-1 if body.kind == "payment" else 1),
                         f"{'Usado' if body.kind == 'payment' else 'Devolvido'} em {order['number']}", order_id)
    move = {"id": body.request_id, "kind": body.kind, "purpose": body.purpose, "amount_cents": body.amount_cents,
            "method": body.method, "reference": body.reference.strip(), "at": now_iso(), "by": p.name}
    result = await p.repo("orders").update_one({"id": order_id, "updated_at": body.expected_updated_at, **p.edit_scope()},
        {"$set": {"paid_cents": paid, "updated_at": now_iso()}, "$push": {"payment_movements": move}})
    if not result.matched_count:
        raise HTTPException(409, "A encomenda mudou. Atualize e confirme o movimento.")
    label = "Sinal" if body.purpose == "deposit" else "Pagamento" if body.kind == "payment" else "Reembolso"
    await add_event(p, order_id, "payment", f"{label} registado: {body.amount_cents / 100:.2f} EUR")
    if body.kind == "payment":
        await run_automations(p, "payment", {**order, "paid_cents": paid}, key=body.request_id)
    return payment_summary({**order, "paid_cents": paid})


class ReceivedDamageIn(BaseModel):
    index: int = Field(ge=0, le=99)
    quantity: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)


class BlockIn(BaseModel):
    blocked: bool
    reason: str = Field("", max_length=300)
    expected_updated_at: str
    damage: ReceivedDamageIn | None = None


@router.post("/orders/{order_id}/block")
async def block_order(order_id: str, body: BlockIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    if order.get("is_closed") and body.blocked:
        raise HTTPException(422, "Não pode bloquear uma encomenda fechada.")
    reason = body.reason.strip()
    if body.blocked and not reason:
        raise HTTPException(422, "Indique o impedimento.")
    audit_data = None
    if body.damage is not None:
        from decimal import Decimal
        from operational import progress
        if not body.blocked or len(reason) > 180:
            raise HTTPException(422, "Descreva o dano em até 180 caracteres e confirme o bloqueio.")
        if order.get("cancellation") or order.get("blocked") or order.get("updated_at") != body.expected_updated_at:
            raise HTTPException(409, "A encomenda está bloqueada ou mudou. Atualize a ficha.")
        items = progress(order.get("items", []), order.get("delivery_completed", False))
        if body.damage.index >= len(items):
            not_found("Artigo")
        item = items[body.damage.index]
        qty = Decimal(str(body.damage.quantity))
        available = Decimal(str(item["received_qty"])) - Decimal(str(item["delivered_qty"]))
        if qty > available:
            raise HTTPException(422, "O dano não pode ultrapassar a quantidade recebida ainda por entregar.")
        reason = f"Dano em {item['name'][:80]} ({qty.normalize():f}): {reason}"
        audit_data = {"line_id": item.get("line_id"), "damaged_quantity": body.damage.quantity,
                      "article": item["name"]}
    result = await p.repo("orders").update_one({"id": order_id, "updated_at": body.expected_updated_at, **p.edit_scope()},
        {"$set": {"blocked": body.blocked, "blocked_reason": reason if body.blocked else "",
                  "blocked_since": now_iso() if body.blocked else None, "updated_at": now_iso()}})
    if not result.matched_count:
        raise HTTPException(409, "A encomenda mudou. Atualize a ficha.")
    if audit_data is not None:
        await add_event(p, order_id, "damage", reason, changes=audit_data, origin="order_received_damage")
    else:
        await add_event(p, order_id, "block", f"Bloqueada: {reason}" if body.blocked else "Bloqueio resolvido")
    return {"ok": True}


async def quote_record(p, quote_id, edit=False):
    quote = await p.repo("quotes").find_one({"$and": [{"id": quote_id}, p.order_scope()]})
    if not quote:
        not_found("Orçamento")
    if edit and not p.can_edit(quote):
        forbid("Só pode alterar orçamentos que lhe estão atribuídos.")
    return quote


class QuoteIn(OrderIn):
    valid_until: str | None = Field(None, max_length=10)


def quote_validity(body, existing=None):
    value = body.valid_until if "valid_until" in body.model_fields_set else (existing or {}).get("valid_until")
    if value is not None and not valid_date(value):
        raise HTTPException(422, "Indique uma data de validade válida.")
    return value


def quote_is_expired(quote, today):
    until = quote.get("valid_until")
    return quote.get("state") == "draft" and bool(until and valid_date(until) and until < today)


def day_for(p):
    return day(p.tenant.get("timezone", "Europe/Lisbon"))


async def decorate_quotes(p, rows):
    today = day_for(p)
    return await decorate(p, [{**row, "validity_expired": quote_is_expired(row, today)} for row in rows])


def proposal_body(body, p):
    first = next(s["id"] for s in p.tenant["statuses"] if not s["closed"])
    return body.model_copy(update={"status_id": first, "delivery_completed": False})


@router.get("/quotes")
async def list_quotes(offset: int = Query(0, ge=0), q: str = Query("", max_length=120),
                      state: Literal["", "draft", "converting", "converted", "cancelled", "expired", "expiring", "no_validity"] = "",
                      p: Principal = Depends(require("order:read"))):
    parts = [p.order_scope()]
    if q.strip():
        parts.extend(order_search_parts(q))
    if state == "expired":
        parts.append({"state": "draft", "valid_until": {"$gte": "0001-01-01", "$lt": day_for(p)}})
    elif state == "expiring":
        today = date.fromisoformat(day_for(p))
        end = today + timedelta(days=7)
        parts.append({"state": "draft", "valid_until": {"$gte": today.isoformat(), "$lte": end.isoformat()}})
    elif state == "no_validity":
        parts.append({"state": "draft", "$or": [{"valid_until": {"$exists": False}}, {"valid_until": None}, {"valid_until": ""}]})
    elif state:
        parts.append({"state": state})
    query = {"$and": parts} if len(parts) > 1 else parts[0]
    sort = [("valid_until", 1), ("id", 1)] if state == "expiring" else [("updated_at", -1), ("id", 1)]
    rows = await p.repo("quotes").find(query, sort=sort, skip=offset, limit=30)
    return {"items": await decorate_quotes(p, rows), "total": await p.repo("quotes").count(query)}


@router.post("/quotes", status_code=201)
@atomic
async def create_quote(body: QuoteIn, p: Principal = Depends(require("order:create"))):
    fields, names = await order_fields(p, proposal_body(body, p), None)
    fields["valid_until"] = quote_validity(body)
    if body.request_id:
        previous = await p.repo("quotes").find_one({"request_id": body.request_id, "created_by": p.user_id, **p.order_scope()})
        if previous:
            return (await decorate_quotes(p, [previous]))[0]
    counter = await db.tenants.find_one_and_update({"id": p.tenant_id}, {"$inc": {"quote_seq": 1}}, return_document=ReturnDocument.AFTER)
    number, now = f"ORC-{counter['quote_seq']:04d}", now_iso()
    record = {"id": new_id(), "number": number, **fields, "state": "draft", "created_by": p.user_id,
              "created_at": now, "updated_at": now, "search": _search(number, fields, names)}
    if body.request_id:
        record["request_id"] = body.request_id
    try:
        await p.repo("quotes").insert(record)
    except Exception as exc:
        from pymongo.errors import DuplicateKeyError
        if not isinstance(exc, DuplicateKeyError):
            raise
        previous = await p.repo("quotes").find_one({"request_id": body.request_id, "created_by": p.user_id, **p.order_scope()})
        if not previous:
            raise HTTPException(409, "Orçamento já registado.")
        record = previous
    from routes_requests import settle_origin
    await settle_origin(p, body.origin, "quote", record)
    return (await decorate_quotes(p, [record]))[0]


@router.get("/quotes/{quote_id}")
async def get_quote(quote_id: str, p: Principal = Depends(require("order:read"))):
    return (await decorate_quotes(p, [await quote_record(p, quote_id)]))[0]


@router.put("/quotes/{quote_id}")
async def update_quote(quote_id: str, body: QuoteIn, p: Principal = Depends(require("order:update"))):
    old = await quote_record(p, quote_id, True)
    if old["state"] != "draft" or old["updated_at"] != body.expected_updated_at:
        raise HTTPException(409, "O orçamento foi alterado ou já não está em edição.")
    fields, names = await order_fields(p, proposal_body(body, p), old)
    fields["valid_until"] = quote_validity(body, old)
    update = {**fields, "updated_at": now_iso(), "search": _search(old["number"], fields, names)}
    result = await p.repo("quotes").update_one({"id": quote_id, "state": "draft", "updated_at": old["updated_at"], **p.edit_scope()}, {"$set": update})
    if not result.matched_count:
        raise HTTPException(409, "O orçamento mudou. Atualize a ficha.")
    return (await decorate_quotes(p, [{**old, **update}]))[0]


class QuoteAction(BaseModel):
    expected_updated_at: str


@router.post("/quotes/{quote_id}/cancel")
async def cancel_quote(quote_id: str, body: QuoteAction, p: Principal = Depends(require("order:update"))):
    await quote_record(p, quote_id, True)
    result = await p.repo("quotes").update_one({"id": quote_id, "state": "draft", "updated_at": body.expected_updated_at, **p.edit_scope()}, {"$set": {"state": "cancelled", "updated_at": now_iso()}})
    if not result.matched_count:
        raise HTTPException(409, "O orçamento já mudou.")
    return {"ok": True}


@router.post("/quotes/{quote_id}/convert")
@atomic
async def convert_quote(quote_id: str, body: QuoteAction, p: Principal = Depends(require("order:create"))):
    old = await quote_record(p, quote_id, True)
    if old["state"] == "converted":
        return (await decorate(p, [await load_order(p, old["order_id"])]))[0]
    if old["state"] not in ("draft", "converting"):
        raise HTTPException(409, "O orçamento não pode ser convertido.")
    if quote_is_expired(old, day_for(p)):
        raise HTTPException(409, "A validade terminou. Reveja a proposta antes de a converter.")
    payload = {**old, "items": [{k:v for k,v in item.items() if k != "line_id"} for item in old.get("items", [])]}
    payload.pop("request_id", None)
    conversion = proposal_body(OrderIn(**payload), p)
    if old["state"] == "draft":
        await order_fields(p, conversion, None)
        result = await p.repo("quotes").update_one({"id": quote_id, "state": "draft", "updated_at": body.expected_updated_at, **p.edit_scope()}, {"$set": {"state": "converting", "updated_at": now_iso()}})
        if not result.matched_count:
            raise HTTPException(409, "O orçamento mudou. Atualize antes de converter.")
    order = await _create_order(conversion, p, quote_id=quote_id, complete=True)
    from routes_approvals import sync_authorization
    await sync_authorization(p, order["id"])
    await p.repo("quotes").update_one({"id": quote_id, "state": "converting"}, {"$set": {"state": "converted", "order_id": order["id"], "updated_at": now_iso()}})
    return order


@router.get("/suppliers/{supplier_id}/performance")
async def supplier_performance(supplier_id: str, p: Principal = Depends(require("catalog:read"))):
    from operational import supplier_pending_receipts, supplier_statistics
    if not await p.repo("suppliers").find_one({"id": supplier_id}):
        not_found("Fornecedor")
    query = {"items.supplier_id": supplier_id, **p.order_scope()}
    rows = await p.repo("orders").find(query, limit=1000, sort=[("updated_at", -1)])
    result = {**supplier_statistics(rows, {supplier_id}, include_distribution=True, time_zone=p.tenant.get("timezone", "Europe/Lisbon"))[supplier_id],
              "limited": await p.repo("orders").count(query) > len(rows)}
    if p.can("order:read"):
        result["pending_receipts"] = supplier_pending_receipts(rows, supplier_id, day_for(p))
    return result


@router.get("/orders/{order_id}/pdf")
async def order_pdf(order_id: str, p: Principal = Depends(require("order:read"))):
    order = (await decorate(p, [await load_order(p, order_id)]))[0]
    return Response(make_pdf(p.tenant, order, "Encomenda"), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="encomenda-{order_id}.pdf"'})


@router.get("/quotes/{quote_id}/pdf")
async def quote_pdf(quote_id: str, p: Principal = Depends(require("order:read"))):
    quote = (await decorate(p, [await quote_record(p, quote_id)]))[0]
    return Response(make_pdf(p.tenant, quote, "Orçamento"), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="orcamento-{quote_id}.pdf"'})


class ConsentIn(BaseModel):
    status: Literal["granted", "withdrawn", "unknown"]
    purpose: str = Field(min_length=1, max_length=120)
    source: str = Field(min_length=1, max_length=240)


@router.get("/customers/{customer_id}/consent")
async def get_consent(customer_id: str, p: Principal = Depends(require("catalog:write"))):
    customer = await p.repo("customers").find_one({"id": customer_id}, projection={"consent_history": 1})
    if not customer:
        not_found("Cliente")
    return {"items": customer.get("consent_history", [])}


@router.post("/customers/{customer_id}/consent")
async def record_consent(customer_id: str, body: ConsentIn, p: Principal = Depends(require("catalog:write"))):
    customer = await p.repo("customers").find_one({"id": customer_id})
    if not customer:
        not_found("Cliente")
    if not body.purpose.strip() or not body.source.strip():
        raise HTTPException(422, "Indique a finalidade e a origem do registo.")
    event = {**body.model_dump(), "at": now_iso(), "by": p.name}
    result = await p.repo("customers").update_one({"id": customer_id, "consent_history.499": {"$exists": False}}, {"$push": {"consent_history": event}, "$set": {"updated_at": now_iso()}})
    if not result.matched_count:
        raise HTTPException(409, "Limite de registos atingido.")
    return {"ok": True}


@router.get("/customers/{customer_id}/privacy-export")
async def privacy_export(customer_id: str, p: Principal = Depends(require("catalog:export"))):
    customer = await p.repo("customers").find_one({"id": customer_id})
    if not customer:
        not_found("Cliente")
    query = {"customer_id": customer_id, **p.order_scope()}
    orders = await p.repo("orders").find(query, projection={"id":1,"number":1,"title":1,"created_at":1,"due_date":1,"total":1,"delivery_address":1}, limit=5000)
    quotes = await p.repo("quotes").find(query, projection={"id":1,"number":1,"title":1,"created_at":1,"total":1}, limit=5000)
    customer = {k:v for k,v in customer.items() if k not in ("tenant_id","search","created_by")}
    import json
    payload = {"customer": customer, "orders": orders, "quotes": quotes, "truncated": await p.repo("orders").count(query)>len(orders) or await p.repo("quotes").count(query)>len(quotes)}
    return Response(json.dumps(payload, ensure_ascii=False), media_type="application/json", headers={"Content-Disposition": "attachment; filename=cliente-dados.json"})


def platform_admin(user):
    allowed = {i.strip() for i in os.environ.get("CAIS_PLATFORM_ADMIN_IDS", "").split(",") if i.strip()}
    return user["user_id"] in allowed


class TicketIn(BaseModel):
    subject: str = Field(min_length=3, max_length=120)
    message: str = Field(min_length=3, max_length=3000)
    category: Literal["technical", "billing", "privacy", "other"] = "technical"


@router.get("/support")
async def tickets(p: Principal = Depends(current_principal)):
    scope = {} if p.can("settings:manage") else {"created_by": p.user_id}
    rows = await p.repo("support_tickets").find(scope, sort=[("updated_at", -1)], limit=100)
    return {"items": [{k:v for k,v in t.items() if k not in ("tenant_id", "env")} for t in rows]}


@router.post("/support", status_code=201)
async def create_ticket(body: TicketIn, p: Principal = Depends(current_principal)):
    if not body.subject.strip() or not body.message.strip():
        raise HTTPException(422, "Indique assunto e mensagem.")
    if await p.repo("support_tickets").count({"created_by": p.user_id, "state": "open"}) >= 20:
        raise HTTPException(429, "Já tem 20 pedidos em aberto. Aguarde uma resposta.")
    ticket = {"id": new_id(), **body.model_dump(), "created_by": p.user_id, "state": "open",
              "env": env_name(), "created_at": now_iso(), "updated_at": now_iso()}
    await p.repo("support_tickets").insert(ticket)
    return {"id": ticket["id"]}


@router.get("/platform/overview")
async def platform_overview(user: dict = Depends(current_user)):
    if not platform_admin(user):
        forbid()
    tenant_ids = await db.users.distinct("tenant_id", {"tenant_id": {"$ne": None}, **in_env()})
    tickets = await db.support_tickets.find({"env": env_name(), "state": "open", "is_deleted": {"$ne": True}},
        {"_id": 0, "id": 1, "tenant_id": 1, "subject": 1, "message": 1, "category": 1, "created_at": 1}).sort("created_at", 1).limit(100).to_list(100)
    return {"companies": len(tenant_ids), "users": await db.users.count_documents(in_env()),
            "open_tickets": await db.support_tickets.count_documents({"env": env_name(), "state": "open", "is_deleted": {"$ne": True}}), "tickets": tickets}


class TicketReply(BaseModel):
    reply: str = Field(min_length=1, max_length=3000)
    resolve: bool = True


@router.post("/platform/support/{ticket_id}")
async def reply_ticket(ticket_id: str, body: TicketReply, user: dict = Depends(current_user)):
    if not platform_admin(user):
        forbid()
    if not body.reply.strip():
        raise HTTPException(422, "Escreva a resposta.")
    result = await db.support_tickets.update_one({"id": ticket_id, "env": env_name(), "state": "open", "is_deleted": {"$ne": True}},
        {"$set": {"reply": body.reply.strip(), "state": "resolved" if body.resolve else "open", "updated_at": now_iso(), "replied_by": user["user_id"]}})
    if not result.matched_count:
        not_found("Pedido de suporte")
    return {"ok": True}
