"""Dinheiro: contas correntes, pedidos de pagamento MB Way/Multibanco e ponte para a faturação certificada.

As chaves de cada serviço pertencem a uma só empresa: sem `*_TENANT_ID` igual ao da empresa, nada é enviado."""
import hmac
import os
import re
import secrets
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from typing import Literal, Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from authz import Principal, forbid, in_env, not_found, principal_for_user, require
from automation import run_automations
from commercial import payment_summary
from core import db, new_id, now_iso, valid_date
from fulfil import save_order, today
from messages import queue_message
from planning import BUCKETS, STAGES, aging, dunning_stage
from policy import euro, line_cents, policy, vat_breakdown
from routes_insights import _csv, _money_from_cents
from routes_orders import add_event, contact_name, editable_order
from runtime_mode import MODE
from uow import atomic

router = APIRouter(prefix="/api")
money = require("payment:manage")


def service_key(p, prefix, *names):
    """Lê as chaves só para a empresa a que pertencem. Na demonstração nunca há ligação a serviços."""
    if MODE == "demo" or os.environ.get(f"{prefix}_TENANT_ID", "").strip() != p.tenant_id:
        return None
    values = [os.environ.get(f"{prefix}_{name}", "").strip() for name in names]
    return values if all(values) else None


async def post_json(url, body, **extra):
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            reply = await client.post(url, json=body, **extra)
            reply.raise_for_status()
            return reply.json()
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(502, "O serviço não respondeu. Tente novamente dentro de momentos.") from error


# Contas correntes --------------------------------------------------------------------------------
async def open_orders(p, **query):
    rows = await p.repo("orders").find({"cancellation": {"$exists": False}, **query}, limit=20000,
                                       projection={k: 1 for k in ("id", "number", "customer_id", "customer_contact", "total", "paid_cents", "returned_cents", "delivered_at", "created_at", "updated_at", "is_closed")})
    return [o for o in rows if payment_summary(o)["outstanding_cents"] > 0]


def reminder_text(p, customer, account, stage):
    numbers = ", ".join(o["number"] for o in account["orders"] if o["days_late"])
    value = euro(account["overdue_cents"])
    return {1: f"Olá. Está por regularizar {value} ({numbers}). Se já pagou, ignore esta mensagem.",
            2: f"Continua por regularizar {value}, vencidos há {account['days_late']} dias ({numbers}). Consegue indicar-nos uma data de pagamento?",
            3: f"Último aviso: {value} por regularizar há {account['days_late']} dias ({numbers}). Contacte-nos para evitar a suspensão de novas encomendas."}[stage] + f"\n\n{p.tenant['name']}"


@router.get("/accounts")
async def accounts(p: Principal = Depends(money)):
    if p.order_scope():
        forbid("As contas correntes mostram todas as encomendas. Peça a um gestor.")
    now, groups = today(p), {}
    for order in await open_orders(p, customer_id={"$ne": None}):
        groups.setdefault(order["customer_id"], []).append(order)
    customers = {c["id"]: c for c in await p.repo("customers").find({"id": {"$in": list(groups)}}, limit=5000)}
    rows, totals = [], {key: 0 for key, _ in BUCKETS}
    for cid, orders in groups.items():
        customer = customers.get(cid)
        if not customer:
            continue
        account = aging(orders, customer.get("payment_terms_days"), now)
        for key, value in account["buckets"].items():
            totals[key] += value
        stage, sent = dunning_stage(account["days_late"]), customer.get("dunning") or {}
        # Um aviso de um atraso antigo não conta para uma dívida nova.
        reached = sent.get("stage", 0) if sent.get("orders") and set(sent["orders"]) & {o["id"] for o in account["orders"] if o["days_late"]} else 0
        rows.append({"id": cid, "name": customer["name"], "phone": customer.get("phone", ""), "email": customer.get("email", ""), "terms_days": customer.get("payment_terms_days"),
                     "credit_cents": customer.get("credit_cents", 0), "limit_cents": customer.get("credit_limit_cents"), **account, "stage": stage, "stage_name": STAGES[stage - 1][1] if stage else "",
                     "reminded_stage": reached, "reminded_on": sent.get("on") if reached else None, "reminder_due": stage > reached})
    return {"items": sorted(rows, key=lambda r: (-r["overdue_cents"], -r["outstanding_cents"])), "buckets": [{"key": k, "name": n, "cents": totals[k]} for k, n in BUCKETS],
            "outstanding_cents": sum(totals.values()), "overdue_cents": sum(v for k, v in totals.items() if k != "current")}


@router.get("/accounts.csv")
async def accounts_csv(p: Principal = Depends(money)):
    if not p.can("order:export"):
        forbid()
    data = await accounts(p)
    return _csv("contas-correntes.csv", ["Cliente", "Encomenda", "Vence em", "Dias de atraso", "Por receber (EUR)"],
                [[r["name"], o["number"], o["due_on"] or "por entregar", o["days_late"], _money_from_cents(o["outstanding_cents"])] for r in data["items"] for o in r["orders"]])


@router.post("/accounts/{customer_id}/remind")
@atomic
async def remind(customer_id: str, p: Principal = Depends(money)):
    row = next((r for r in (await accounts(p))["items"] if r["id"] == customer_id), None)
    if not row or not row["overdue_cents"]:
        raise HTTPException(409, "Este cliente não tem valores vencidos.")
    if not row["phone"] and not row["email"]:
        raise HTTPException(422, "Falta o telemóvel ou o email deste cliente.")
    late = [o for o in row["orders"] if o["days_late"]]
    text = reminder_text(p, row, row, row["stage"])
    await p.repo("customers").update_one({"id": customer_id}, {"$set": {"dunning": {"stage": row["stage"], "on": today(p), "by": p.name, "orders": [o["id"] for o in late]}}})
    await add_event(p, late[0]["id"], "reminder", f"{row['stage_name']} de pagamento preparado: {euro(row['overdue_cents'])}")
    return {"text": text, "phone": row["phone"], "email": row["email"], "subject": f"{row['stage_name']} de pagamento · {p.tenant['name']}"}


class ReceiveIn(BaseModel):
    amount_cents: int = Field(gt=0, le=1_000_000_000_000)
    method: Literal["cash", "card", "transfer", "mbway", "multibanco", "other"] = "transfer"
    reference: str = Field("", max_length=120)
    request_id: str = Field(min_length=16, max_length=60)


@router.post("/accounts/{customer_id}/receive")
@atomic
async def receive(customer_id: str, body: ReceiveIn, p: Principal = Depends(money)):
    """Um recebimento por conta paga primeiro o que venceu há mais tempo."""
    customer = await p.repo("customers").find_one({"id": customer_id})
    if not customer or p.order_scope():
        not_found("Cliente")
    if await p.repo("orders").find_one({"customer_id": customer_id, "payment_movements.batch": body.request_id}, projection={"id": 1}):
        return {"ok": True, "orders": []}
    orders = {o["id"]: o for o in await open_orders(p, customer_id=customer_id)}
    account = aging(list(orders.values()), customer.get("payment_terms_days"), today(p))
    if body.amount_cents > account["outstanding_cents"]:
        raise HTTPException(422, f"Este cliente só deve {euro(account['outstanding_cents'])}.")
    left, paid = body.amount_cents, []
    for entry in account["orders"]:
        part = min(left, entry["outstanding_cents"])
        if part <= 0:
            break
        await record_payment(p, orders[entry["id"]], part, body.method, body.reference.strip() or "Recebimento por conta", batch=body.request_id)
        paid.append({"number": entry["number"], "amount_cents": part, "settled": part == entry["outstanding_cents"]})
        left -= part
    return {"ok": True, "orders": paid}


async def record_payment(p, order, amount, method, reference, **extra):
    move = {"id": new_id(), "kind": "payment", "purpose": "standard", "amount_cents": amount, "method": method, "reference": reference[:120], "at": now_iso(), "by": p.name, **extra}
    fresh = await save_order(p, order, {"paid_cents": order.get("paid_cents", 0) + amount}, push={"payment_movements": move}, scope=False)
    await add_event(p, order["id"], "payment", f"Pagamento registado: {euro(amount)} · {reference}")
    await run_automations(p, "payment", fresh, key=move["id"])
    return fresh


# MB Way e Multibanco -----------------------------------------------------------------------------
class PayRequestIn(BaseModel):
    method: Literal["multibanco", "mbway"]
    amount_cents: int = Field(gt=0, le=9_999_999)
    phone: str = Field("", max_length=20)
    entity: str = Field("", max_length=5, pattern=r"^\d*$")
    reference: str = Field("", max_length=11, pattern=r"^[\d ]*$")
    days: int = Field(3, ge=1, le=60)


def pay_view(row):
    late = row["state"] == "pending" and row["expires_on"] < now_iso()[:10]
    return {**{k: row.get(k) for k in ("id", "order_id", "number", "method", "amount_cents", "entity", "reference", "phone", "expires_on", "automatic", "created_at", "paid_at")},
            "state": "expired" if late else row["state"]}


@router.post("/orders/{order_id}/payment-requests", status_code=201)
async def ask_payment(order_id: str, body: PayRequestIn, p: Principal = Depends(money)):
    order = await editable_order(p, order_id)
    owed = payment_summary(order)["outstanding_cents"]
    waiting = [r for r in await p.repo("payment_requests").find({"order_id": order_id, "state": "pending"}, limit=100) if pay_view(r)["state"] == "pending"]
    if body.amount_cents > owed - sum(r["amount_cents"] for r in waiting):
        raise HTTPException(422, f"Faltam {euro(owed)}" + (" e já há um pedido à espera de pagamento." if waiting else "."))
    phone = re.sub(r"\D", "", body.phone)[-9:]
    if body.method == "mbway" and not re.fullmatch(r"9\d{8}", phone):
        raise HTTPException(422, "Indique um telemóvel português com MB Way.")
    amount, code = f"{Decimal(body.amount_cents) / 100:.2f}", "C" + "".join(secrets.choice("ABCDEFGHJKLMNPQRSTUVWXYZ23456789") for _ in range(13))
    row = {"id": new_id(), "order_id": order_id, "number": order["number"], "method": body.method, "amount_cents": body.amount_cents, "phone": phone if body.method == "mbway" else "",
           "entity": body.entity, "reference": body.reference.replace(" ", ""), "code": code, "state": "pending", "automatic": False, "created_at": now_iso(), "created_by": p.name,
           "expires_on": (datetime.now(timezone.utc) + timedelta(days=body.days)).date().isoformat()}
    keys = service_key(p, "IFTHENPAY", "MB_KEY", "CALLBACK_KEY") if body.method == "multibanco" else service_key(p, "IFTHENPAY", "MBWAY_KEY", "CALLBACK_KEY")
    if keys and body.method == "multibanco":
        reply = await post_json("https://api.ifthenpay.com/multibanco/reference/init", {"mbKey": keys[0], "orderId": code, "amount": amount, "description": order["number"], "expiryDays": body.days})
        if str(reply.get("Status")) != "0" or not reply.get("Reference"):
            raise HTTPException(502, "Não foi possível gerar a referência. Tente novamente.")
        row.update(entity=str(reply["Entity"]), reference=str(reply["Reference"]).replace(" ", ""), provider_id=reply.get("RequestId"), automatic=True)
    elif keys:
        reply = await post_json("https://api.ifthenpay.com/spg/payment/mbway", {"mbWayKey": keys[0], "orderId": code, "amount": amount, "mobileNumber": f"351#{phone}", "description": order["number"]})
        if str(reply.get("Status")) != "000":
            raise HTTPException(502, "O pedido MB Way não foi aceite. Confirme o telemóvel e tente novamente.")
        row.update(provider_id=reply.get("RequestId"), automatic=True)
    elif body.method == "multibanco" and (len(row["entity"]) != 5 or len(row["reference"]) != 9):
        raise HTTPException(422, "Indique a entidade (5 algarismos) e a referência (9 algarismos) dadas pelo seu banco.")
    await p.repo("payment_requests").insert(row)
    await add_event(p, order_id, "payment_request", f"Pedido de {euro(body.amount_cents)} por {'Multibanco' if body.method == 'multibanco' else 'MB Way'}" + (" enviado" if row["automatic"] else " registado"))
    text = (f"Para pagar a encomenda {order['number']}: entidade {row['entity']}, referência {' '.join(re.findall('...', row['reference']))}, valor {euro(body.amount_cents)}." if body.method == "multibanco"
            else f"Pedimos {euro(body.amount_cents)} por MB Way para a encomenda {order['number']}. Confirme na aplicação.")
    await queue_message(p, order, "custom", "pay:" + row["id"], text=text)
    return {**pay_view(row), "text": text}


@router.get("/payment-requests")
async def list_requests(order_id: str = Query("", max_length=64), p: Principal = Depends(money)):
    rows = await p.repo("payment_requests").find({"order_id": order_id} if order_id else {}, sort=[("created_at", -1)], limit=200)
    orders = {o["id"]: o for o in await p.repo("orders").find({"$and": [p.order_scope(), {"id": {"$in": [r["order_id"] for r in rows]}}]}, limit=200, projection={"id": 1, "customer_id": 1, "customer_contact": 1})}
    names = {c["id"]: c["name"] for c in await p.repo("customers").find({"id": {"$in": [o.get("customer_id") for o in orders.values()]}}, limit=200, projection={"id": 1, "name": 1})}
    return {"automatic": {"multibanco": bool(service_key(p, "IFTHENPAY", "MB_KEY", "CALLBACK_KEY")), "mbway": bool(service_key(p, "IFTHENPAY", "MBWAY_KEY", "CALLBACK_KEY"))},
            "items": [{**pay_view(r), "customer_name": names.get(orders[r["order_id"]].get("customer_id")) or contact_name(orders[r["order_id"]].get("customer_contact"))} for r in rows if r["order_id"] in orders]}


async def settle_request(p, row):
    """O mesmo aviso de pagamento pode chegar duas vezes; só a primeira conta."""
    order = await p.repo("orders").find_one({"id": row["order_id"]})
    if not order or order.get("cancellation"):
        raise HTTPException(409, "A encomenda foi cancelada. Devolva o valor ao cliente.")
    if row["amount_cents"] > payment_summary(order)["outstanding_cents"]:
        raise HTTPException(409, "A encomenda já não deve este valor. Confirme os pagamentos.")
    claimed = await p.repo("payment_requests").update_one({"id": row["id"], "state": "pending"}, {"$set": {"state": "paid", "paid_at": now_iso()}})
    if claimed.matched_count:
        label = f"Multibanco {row['reference']}" if row["method"] == "multibanco" else f"MB Way {row['phone']}"
        await record_payment(p, order, row["amount_cents"], row["method"], label, request=row["id"])


class PayState(BaseModel):
    state: Literal["paid", "cancelled"]


@router.post("/payment-requests/{request_id}")
@atomic
async def mark_request(request_id: str, body: PayState, p: Principal = Depends(money)):
    row = await p.repo("payment_requests").find_one({"id": request_id})
    if not row:
        not_found("Pedido de pagamento")
    await editable_order(p, row["order_id"])
    if row["state"] != "pending":
        raise HTTPException(409, "Este pedido já foi tratado.")
    if body.state == "paid":
        await settle_request(p, row)
    else:
        await p.repo("payment_requests").update_one({"id": request_id, "state": "pending"}, {"$set": {"state": "cancelled"}})
    return {"ok": True}


@router.get("/public/payments/ifthenpay")
@atomic
async def ifthenpay_callback(key: str = Query("", max_length=60), orderId: str = Query("", max_length=30), amount: str = Query("", max_length=20)):
    """Aviso do ifthenpay. Confirma a chave, o pedido e o valor antes de marcar como pago."""
    expected = os.environ.get("IFTHENPAY_CALLBACK_KEY", "").strip()
    if len(expected) < 16 or not hmac.compare_digest(key.encode(), expected.encode()):
        raise HTTPException(403, "Pedido recusado.")
    row = await db.payment_requests.find_one({"code": orderId, "tenant_id": os.environ.get("IFTHENPAY_TENANT_ID", "").strip(), "automatic": True, "is_deleted": {"$ne": True}}, {"_id": 0})
    if not row:
        not_found("Pedido de pagamento")
    try:
        same = Decimal(amount) * 100 == row["amount_cents"]
    except InvalidOperation:
        same = False
    if not same:
        raise HTTPException(409, "O valor não corresponde ao pedido.")
    tenant = await db.tenants.find_one({"id": row["tenant_id"]}, {"_id": 0})
    owner = await db.users.find_one({"tenant_id": row["tenant_id"], "role": "admin", **in_env()}, {"_id": 0})
    if not tenant or not owner:
        not_found("Empresa")
    if row["state"] == "pending":
        p = principal_for_user(owner, tenant)
        p.name = "Pagamento automático"
        await settle_request(p, row)
    return {"ok": True}


# Faturação ---------------------------------------------------------------------------------------
class InvoiceIn(BaseModel):
    number: str = Field(min_length=1, max_length=60)
    date: str = Field(max_length=10)
    atcud: str = Field("", max_length=60)


def to_bill(order) -> bool:
    return bool(order.get("items")) and not order.get("invoice") and not order.get("cancellation") and bool(order.get("delivery_completed") or order.get("paid_cents"))


@router.get("/billing")
async def billing(p: Principal = Depends(money)):
    from routes_orders import decorate
    rows = await p.repo("orders").find({"$and": [p.order_scope(), {"cancellation": {"$exists": False}, "$or": [{"delivery_completed": True}, {"paid_cents": {"$gt": 0}}, {"invoice": {"$exists": True}}]}]}, sort=[("updated_at", -1)], limit=500)
    waiting, done = [r for r in rows if to_bill(r)], [r for r in rows if r.get("invoice")]
    tax = {c["id"]: c.get("tax_id", "") for c in await p.repo("customers").find({"id": {"$in": [r.get("customer_id") for r in waiting[:100]]}}, limit=200, projection={"id": 1, "tax_id": 1})}

    def line(o):
        return {"id": o["id"], "number": o["number"], "customer_name": o["customer_name"], "tax_id": tax.get(o.get("customer_id"), ""), "total_cents": o["payment"]["total_cents"], "net_cents": o["vat"]["net_cents"],
                "vat_cents": o["vat"]["vat_cents"], "delivered_at": o.get("delivered_at"), "invoice": o.get("invoice"), "draft": o.get("invoice_draft")}
    return {"provider": bool(service_key(p, "INVOICEXPRESS", "ACCOUNT", "API_KEY")), "waiting": [line(o) for o in await decorate(p, waiting[:100])], "done": [line(o) for o in await decorate(p, done[:50])],
            "waiting_cents": sum(payment_summary(o)["total_cents"] for o in waiting)}


@router.get("/billing.csv")
async def billing_csv(p: Principal = Depends(money)):
    """Uma linha por artigo, com base e IVA separados: o que um programa certificado precisa para faturar."""
    if not p.can("order:export"):
        forbid()
    rows, default = [], policy(p.tenant)["default_vat"]
    orders = [o for o in await p.repo("orders").find({"$and": [p.order_scope(), {"cancellation": {"$exists": False}}]}, sort=[("updated_at", -1)], limit=2000) if to_bill(o)]
    people = {c["id"]: c for c in await p.repo("customers").find({"id": {"$in": [o.get("customer_id") for o in orders]}}, limit=2000)}
    for order in orders:
        customer = people.get(order.get("customer_id")) or {"name": contact_name(order.get("customer_contact"))}
        for item in order["items"]:
            one = vat_breakdown({"items": [item], "discount_pct": order.get("discount_pct")}, default)
            rate = one["rows"][0]["rate"]
            rows.append([order["number"], customer.get("name", ""), customer.get("tax_id", ""), item.get("sku", ""), item["name"], f"{item['qty']:g}".replace(".", ","), _money_from_cents(one["net_cents"]), rate,
                         _money_from_cents(one["vat_cents"]), _money_from_cents(one["net_cents"] + one["vat_cents"])])
    return _csv("para-faturar.csv", ["Encomenda", "Cliente", "NIF", "Referência", "Artigo", "Quantidade", "Base (EUR)", "IVA (%)", "IVA (EUR)", "Total (EUR)"], rows)


@router.post("/orders/{order_id}/invoice")
@atomic
async def register_invoice(order_id: str, body: InvoiceIn, p: Principal = Depends(money)):
    """O Cais não emite faturas: guarda o número da que foi emitida no programa certificado."""
    order = await editable_order(p, order_id)
    if not body.number.strip() or not valid_date(body.date) or body.date > today(p):
        raise HTTPException(422, "Indique o número da fatura e a data em que foi emitida.")
    if order.get("cancellation"):
        raise HTTPException(409, "A encomenda foi cancelada.")
    other = await p.repo("orders").find_one({"invoice.number": body.number.strip(), "id": {"$ne": order_id}})
    if other:
        raise HTTPException(409, f"Esta fatura já está na encomenda {other['number']}.")
    before = (order.get("invoice") or {}).get("number")
    await p.repo("orders").update_one({"id": order_id}, {"$set": {"invoice": {"number": body.number.strip(), "date": body.date, "atcud": body.atcud.strip(), "at": now_iso(), "by": p.name}}})
    await add_event(p, order_id, "invoice", f"Fatura {body.number.strip()} registada" + (f" em vez de {before}" if before else ""))
    return {"ok": True}


@router.post("/orders/{order_id}/invoice-draft", status_code=201)
async def invoice_draft(order_id: str, p: Principal = Depends(money)):
    """Cria um rascunho no InvoiceXpress. Emitir é um ato fiscal: fica para a pessoa, no programa certificado."""
    order = await editable_order(p, order_id)
    keys = service_key(p, "INVOICEXPRESS", "ACCOUNT", "API_KEY")
    if not keys or not re.fullmatch(r"[a-zA-Z0-9-]{1,60}", keys[0]):
        raise HTTPException(409, "Ainda não há programa de faturação ligado. Exporte os dados e registe depois o número da fatura.")
    if order.get("invoice") or order.get("invoice_draft"):
        raise HTTPException(409, "Esta encomenda já tem documento.")
    customer = await p.repo("customers").find_one({"id": order.get("customer_id")}) if order.get("customer_id") else {}
    default, factor, items, exempt = policy(p.tenant)["default_vat"], 1 - Decimal(str(order.get("discount_pct") or 0)) / 100, [], False
    for item in order["items"]:
        rate = default if item.get("vat_rate") is None else item["vat_rate"]
        exempt |= rate == 0
        gross = Decimal(line_cents(item)) / 100 * (1 if item.get("shipping") else factor)
        items.append({"name": (item.get("sku") or item.get("ean13") or item["name"])[:60], "description": item["name"], "quantity": item["qty"],
                      "unit_price": float((gross / Decimal(str(item["qty"])) / (1 + Decimal(rate) / 100)).quantize(Decimal("0.00001"))), "tax": {"name": f"IVA{rate}"}})
    if exempt:
        raise HTTPException(409, "Há artigos isentos de IVA. Crie este documento no programa de faturação, onde se escolhe o motivo da isenção.")
    if order.get("returned_cents"):
        raise HTTPException(409, "Há devoluções nesta encomenda. Crie o documento no programa de faturação.")
    when = "/".join(reversed(today(p).split("-")))
    name = (customer or {}).get("name") or contact_name(order.get("customer_contact")) or "Consumidor final"
    reply = await post_json(f"https://{keys[0]}.app.invoicexpress.com/invoices.json", {"proprietary_uid": order_id, "invoice": {"date": when, "due_date": when, "reference": order["number"],
        "client": {"name": name, "code": (customer or {}).get("id") or order_id, **({"fiscal_id": customer["tax_id"]} if (customer or {}).get("tax_id") else {})}, "items": items}}, params={"api_key": keys[1]})
    draft = {"id": str((reply.get("invoice") or {}).get("id") or ""), "url": (reply.get("invoice") or {}).get("permalink") or "", "at": now_iso()}
    await p.repo("orders").update_one({"id": order_id}, {"$set": {"invoice_draft": draft}})
    await add_event(p, order_id, "invoice", "Rascunho de fatura criado no InvoiceXpress. Falta emitir.")
    return draft
