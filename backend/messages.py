"""Avisos ao cliente. Ficam sempre preparados; só saem sozinhos se a empresa ligar o envio e houver SMTP."""
import asyncio
import os
import re
import smtplib
from email.message import EmailMessage

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from typing import Literal

from authz import Principal, not_found, require
from core import db, new_id, now_iso
from policy import euro, policy

router = APIRouter(prefix="/api")
SMTP_KEYS = ("SMTP_HOST", "SMTP_FROM")
EMAIL = re.compile(r"[^\s@,;]+@[^\s@,;.]+(?:\.[^\s@,;.]+)+")


def smtp_ready() -> bool:
    return all(os.environ.get(key, "").strip() for key in SMTP_KEYS)


def pt_date(value) -> str:
    return "/".join(reversed(value.split("-"))) if value else ""


def text_for(event, order, company, extra) -> str:
    number, when = order["number"], pt_date(extra.get("date") or order.get("due_date"))
    slot = f", entre as {extra['from']} e as {extra['to']}" if extra.get("from") and extra.get("to") else ""
    return {
        "confirmed": f"A sua encomenda {number} está confirmada." + (f" Data prevista: {when}." if when else ""),
        "delayed": f"A encomenda {number} vai atrasar." + (f" Nova data prevista: {when}." if when else " Entraremos em contacto com a nova data."),
        "ready": f"A encomenda {number} está pronta a levantar. Código: {extra.get('code', '')}."
                 + (f" Guardamos até {pt_date(extra.get('hold_until'))}." if extra.get("hold_until") else ""),
        "scheduled": f"A entrega da encomenda {number} está marcada para {when}{slot}.",
        "out": f"A encomenda {number} está a caminho." + (f" Chegada prevista por volta das {extra['eta']}." if extra.get("eta") else f" Prevemos chegar{slot.removeprefix(',')}." if slot else ""),
        "failed": f"Não conseguimos entregar a encomenda {number}." + (f" Nova data: {when}{slot}." if extra.get("date") else " Entraremos em contacto."),
        "delivered": f"A encomenda {number} foi entregue. Obrigado." + (f" Diga-nos como correu: {extra['link']}" if extra.get("link") else ""),
        "reminder": f"A encomenda {number} continua à sua espera. Código: {extra.get('code', '')}. Guardamos até {pt_date(extra.get('hold_until'))}.",
        "custom": extra.get("text", ""),
        "quote": f"Tem uma proposta para ver e aceitar: {extra.get('link', '')}",
        "payment": extra.get("text") or f"Está por regularizar o valor de {euro(extra.get('amount', 0))} da encomenda {number}.",
    }[event] + f"\n\n{company}"


LABELS = {"confirmed": "Encomenda confirmada", "delayed": "Nova data", "ready": "Pronta a levantar", "scheduled": "Entrega marcada",
          "out": "A caminho", "failed": "Entrega não realizada", "delivered": "Entregue", "reminder": "Lembrete de levantamento",
          "payment": "Pagamento em atraso", "custom": "Aviso da empresa", "quote": "Proposta"}


# Avisos que a empresa pode escrever à sua maneira. Os que levam código ou ligação ficam como estão.
OWN_TEXT = ("confirmed", "delayed", "scheduled", "out", "failed", "delivered")


async def queue_message(p, order, event, key="", **extra):
    """Um aviso por acontecimento. Repetir o pedido não cria outro."""
    if not policy(p.tenant)["messages"]:
        return
    contact = order.get("customer_contact") or {}
    customer = await p.repo("customers").find_one({"id": order.get("customer_id")}) if order.get("customer_id") else None
    customer = customer or {}
    email = (contact.get("email") or customer.get("email") or "").strip()
    phone = (contact.get("phone") or customer.get("phone") or "").strip()
    wanted = (customer.get("preferences") or {}).get("channel")
    if wanted == "none" or not (email or phone):
        return
    channel = "sms" if phone and (wanted in ("sms", "phone") or not email) else "email"
    unique = f"{event}:{order['id']}:{key}"
    if await p.repo("messages").find_one({"key": unique}, projection={"id": 1}):
        return
    await p.repo("messages").insert({
        "id": new_id(), "key": unique, "order_id": order["id"], "number": order["number"], "event": event, "channel": channel,
        "to": phone if channel == "sms" else email, "subject": f"{LABELS[event]} · {order['number']}",
        "body": own_text(p.tenant, event, customer, order) or text_for(event, order, p.tenant["name"], extra), "state": "pending", "created_at": now_iso()})


def own_text(tenant, event, customer, order):
    own = next((t for t in tenant.get("message_templates") or [] if t.get("event") == event), None)
    if not own:
        return ""
    from routes_relations import fill
    return fill(own["text"], tenant, customer or {"name": ""}, order)


def view(row):
    return {**{k: row.get(k) for k in ("id", "order_id", "number", "event", "channel", "to", "subject", "body", "state", "created_at",
                                       "sent_at", "sent_by", "error")}, "label": LABELS.get(row.get("event"), "Aviso")}


@router.get("/messages")
async def list_messages(state: Literal["", "pending", "sent", "dismissed", "failed"] = "pending", order_id: str = Query("", max_length=64),
                        p: Principal = Depends(require("order:read"))):
    query = {**({"state": state} if state else {}), **({"order_id": order_id} if order_id else {})}
    rows = await p.repo("messages").find(query, sort=[("created_at", -1)], limit=200)
    if p.order_scope():
        seen = {o["id"] for o in await p.repo("orders").find({"$and": [p.order_scope(), {"id": {"$in": [r["order_id"] for r in rows]}}]},
                                                             projection={"id": 1}, limit=200)}
        rows = [r for r in rows if r["order_id"] in seen]
    return {"items": [view(r) for r in rows], "automatic": bool(policy(p.tenant)["auto_send"] and smtp_ready()), "smtp": smtp_ready()}


class MessageState(BaseModel):
    state: Literal["sent", "dismissed"]


@router.post("/messages/{message_id}")
async def mark_message(message_id: str, body: MessageState, p: Principal = Depends(require("order:update"))):
    from routes_orders import editable_order
    row = await p.repo("messages").find_one({"id": message_id})
    if not row:
        not_found("Aviso")
    await editable_order(p, row["order_id"])
    result = await p.repo("messages").update_one({"id": message_id, "state": {"$in": ["pending", "failed"]}}, {
        "$set": {"state": body.state, "sent_at": now_iso(), "sent_by": p.name}})
    if not result.matched_count:
        raise HTTPException(409, "Este aviso já foi tratado.")
    return {"ok": True}


def deliver(row, sender_name):
    message = EmailMessage()
    message["Subject"] = row["subject"].replace("\n", " ")
    message["From"] = os.environ["SMTP_FROM"]
    message["To"] = row["to"]
    message.set_content(row["body"])
    port = int(os.environ.get("SMTP_PORT", "587"))
    client = smtplib.SMTP_SSL if port == 465 else smtplib.SMTP
    with client(os.environ["SMTP_HOST"], port, timeout=15) as server:
        if port != 465:
            server.starttls()
        if os.environ.get("SMTP_USER"):
            server.login(os.environ["SMTP_USER"], os.environ.get("SMTP_PASSWORD", ""))
        server.send_message(message)


async def run_messages():
    """Marca antes de enviar: se o servidor cair a meio, prefere não repetir um email ao cliente."""
    if not smtp_ready():
        return
    tenants = {t["id"]: t["name"] async for t in db.tenants.find({"business_rules.auto_send": True}, {"_id": 0, "id": 1, "name": 1})}
    if not tenants:
        return
    query = {"tenant_id": {"$in": list(tenants)}, "state": "pending", "channel": "email", "is_deleted": {"$ne": True}}
    for row in await db.messages.find(query, {"_id": 0}).sort("created_at", 1).limit(50).to_list(50):
        key = {"id": row["id"], "tenant_id": row["tenant_id"]}
        if not EMAIL.fullmatch(row["to"]):
            await db.messages.update_one(key, {"$set": {"state": "failed", "error": "Email inválido."}})
            continue
        claimed = await db.messages.update_one({**key, "state": "pending"}, {"$set": {"state": "sent", "sent_at": now_iso(), "sent_by": "Envio automático"}})
        if not claimed.modified_count:
            continue
        try:
            await asyncio.to_thread(deliver, row, tenants[row["tenant_id"]])
        except Exception as error:
            await db.messages.update_one(key, {"$set": {"state": "failed", "error": type(error).__name__}})
