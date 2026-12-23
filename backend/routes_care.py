"""Depois da venda: área do cliente, propostas aceites à distância, avaliações, reclamações, garantias e clientes a arrefecer."""
import os
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from pydantic import BaseModel, Field
from pymongo import ReturnDocument

from advanced import make_token, token_hash
from authz import Principal, env_name, forbid, in_env, not_found, principal_for_user, require, tenant_members
from automation import run_automations
from commercial import cents, payment_summary
from commercial_pdf import make_pdf
from core import db, new_id, now_iso, valid_date
from fulfil import find_line, products_of, today
from planning import between, cooling, month_add, plus
from policy import policy
from pricing import price_for
from routes_commercial import QuoteAction, convert_quote, quote_is_expired, quote_record
from routes_orders import ItemIn, OrderContactIn, OrderIn, _create_order, add_event, contact_name, decorate, editable_order, load_order, notify
from uow import atomic, session_args

router = APIRouter(prefix="/api")
DAYS = 180


def public_url() -> str:
    return os.environ.get("CAIS_PUBLIC_URL", "").strip().rstrip("/")


async def managers(p):
    return {m["user_id"] for m in await tenant_members(p.tenant_id) if m["role"] in ("admin", "manager")}


def portals_on(tenant) -> bool:
    return (tenant.get("module_flags") or {}).get("portals", True)


# Ligações pessoais -------------------------------------------------------------------------------
class LinkIn(BaseModel):
    days: int = Field(30, ge=1, le=DAYS)


@router.post("/client-area/{kind}/{item_id}/link", status_code=201)
async def create_link(kind: Literal["customer", "quote"], item_id: str, body: LinkIn, p: Principal = Depends(require("order:update"))):
    """O código só se mostra uma vez; no servidor fica apenas a sua impressão."""
    if not portals_on(p.tenant):
        forbid("O acesso de clientes está desligado nesta instalação. Pode ver a página como o cliente a veria.")
    await target(p, kind, item_id, edit=True)
    if await p.repo("client_links").count({"ref_id": item_id, "expires_at": {"$gt": now_iso()}}) >= 20:
        raise HTTPException(409, "Este registo já tem 20 ligações ativas. Revogue-as primeiro.")
    raw, digest = make_token()
    row = {"id": new_id(), "kind": kind, "ref_id": item_id, "token_hash": digest, "env": env_name(), "created_by": p.user_id, "created_at": now_iso(),
           "expires_at": (datetime.now(timezone.utc) + timedelta(days=body.days)).isoformat()}
    await p.repo("client_links").insert(row)
    return {"id": row["id"], "token": raw, "expires_at": row["expires_at"]}


@router.delete("/client-area/{kind}/{item_id}/link")
async def revoke_links(kind: Literal["customer", "quote"], item_id: str, p: Principal = Depends(require("order:update"))):
    await target(p, kind, item_id, edit=True)
    count = 0
    for row in await p.repo("client_links").find({"kind": kind, "ref_id": item_id}, limit=500):
        count += bool(await p.repo("client_links").remove({"id": row["id"]}, p.user_id))
    return {"revoked": count}


async def target(p, kind, item_id, edit=False):
    if kind == "quote":
        return await quote_record(p, item_id, edit)
    if p.order_scope():
        forbid("A área do cliente mostra todas as encomendas. Peça a um gestor.")
    row = await p.repo("customers").find_one({"id": item_id})
    if not row or row.get("archived"):
        not_found("Cliente")
    return row


async def visitor(authorization):
    """Quem abre a ligação age com as permissões de quem a criou, e só sobre aquele registo."""
    raw = (authorization or "").removeprefix("Bearer ")
    link = await db.client_links.find_one({"token_hash": token_hash(raw), "env": env_name(), "expires_at": {"$gt": now_iso()}, "is_deleted": {"$ne": True}},
                                          {"_id": 0}) if 32 <= len(raw) <= 100 else None
    tenant = await db.tenants.find_one({"id": link["tenant_id"]}, {"_id": 0}) if link else None
    user = await db.users.find_one({"user_id": link["created_by"], "tenant_id": link["tenant_id"], **in_env()}, {"_id": 0}) if tenant else None
    p = principal_for_user(user, tenant) if user and portals_on(tenant) else None
    if not p or not p.can("order:update") or not p.can("order:create"):
        not_found("Acesso")
    return link, p


# O que o cliente vê ------------------------------------------------------------------------------
def order_card(p, order):
    status = next((s for s in p.tenant["statuses"] if s["id"] == order["status_id"]), {})
    done = bool(order.get("delivery_completed"))
    review = order.get("review")
    return {"id": order["id"], "number": order["number"], "created_at": order["created_at"][:10], "due_date": order.get("due_date"), "status": status.get("name", ""),
            "tone": status.get("tone", "neutral"), "delivery": order.get("delivery_required"), "done": done, "cancelled": bool(order.get("cancellation")),
            "total_cents": cents(order.get("total")), "outstanding_cents": payment_summary(order)["outstanding_cents"], "score": review["score"] if review else None,
            "can_review": done and not review and not order.get("cancellation"), "can_repeat": any(i.get("product_id") for i in order.get("items") or []),
            "items": [{"name": i["name"], "qty": i["qty"], "delivered": i.get("delivered_qty", 0), "unit_price": i["unit_price"]} for i in order.get("items") or []]}


async def client_view(p, kind, item_id):
    row = await target(p, kind, item_id)
    base = {"kind": kind, "company": p.tenant["name"], "contact": p.tenant.get("contact") or {}, "today": today(p)}
    if kind == "quote":
        customer = await p.repo("customers").find_one({"id": row.get("customer_id")}) if row.get("customer_id") else None
        order = await p.repo("orders").find_one({"id": row["order_id"]}) if row.get("order_id") else None
        state = "expired" if quote_is_expired(row, today(p)) else row["state"]
        return {**base, "id": row["id"], "number": row["number"], "title": row["title"], "state": state, "version": row["updated_at"], "valid_until": row.get("valid_until"),
                "customer_name": (customer or {}).get("name") or contact_name(row.get("customer_contact")), "discount_pct": row.get("discount_pct") or 0,
                "total_cents": cents(row.get("total")), "due_date": row.get("due_date"), "order_number": (order or {}).get("number"),
                "items": [{"name": i["name"], "qty": i["qty"], "unit_price": i["unit_price"], "discount_pct": i.get("discount_pct") or 0} for i in row.get("items") or []]}
    orders = await p.repo("orders").find({"customer_id": item_id}, sort=[("created_at", -1)], limit=100)
    quotes = await p.repo("quotes").find({"customer_id": item_id, "state": "draft"}, sort=[("created_at", -1)], limit=20)
    rule = policy(p.tenant)
    return {**base, "id": row["id"], "customer_name": row["name"], "credit_cents": row.get("credit_cents", 0),
            "points": row.get("points", 0) if rule["loyalty"] else None, "points_value_cents": int(row.get("points", 0) * rule["point_value_cents"]),
            "outstanding_cents": sum(payment_summary(o)["outstanding_cents"] for o in orders), "orders": [order_card(p, o) for o in orders],
            "quotes": [{"id": q["id"], "number": q["number"], "title": q["title"], "total_cents": cents(q.get("total")), "version": q["updated_at"], "valid_until": q.get("valid_until")}
                       for q in quotes if not quote_is_expired(q, today(p))]}


class ClientAction(BaseModel):
    action: Literal["accept", "review", "repeat"]
    ref_id: str = Field(max_length=64)
    version: str = Field("", max_length=64)
    name: str = Field("", max_length=120)
    score: Optional[int] = Field(None, ge=1, le=5)
    comment: str = Field("", max_length=600)
    request_id: Optional[str] = Field(None, min_length=16, max_length=64)


async def client_act(p, kind, item_id, body, *, by):
    row = await target(p, kind, item_id)
    if body.action == "accept":
        quote = row if kind == "quote" and body.ref_id == item_id else await quote_record(p, body.ref_id)
        if kind == "customer" and quote.get("customer_id") != item_id:
            not_found("Orçamento")
        if not body.name.strip():
            raise HTTPException(422, "Escreva o seu nome para aceitar.")
        order = await convert_quote(quote["id"], QuoteAction(expected_updated_at=body.version), p)
        mark = {"name": body.name.strip(), "at": now_iso(), "by": by}
        await p.repo("quotes").update_one({"id": quote["id"]}, {"$set": {"acceptance": mark}})
        await add_event(p, order["id"], "accepted", f"Orçamento {quote['number']} aceite por {mark['name']} ({by})", origin="client")
        await tell(p, order, f"{mark['name']} aceitou o orçamento {quote['number']}. Nasceu a encomenda {order['number']}.")
        return {"ok": True, "number": order["number"], "order_id": order["id"]}
    if kind != "customer":
        not_found("Encomenda")
    order = await p.repo("orders").find_one({"id": body.ref_id, "customer_id": item_id})
    if not order:
        not_found("Encomenda")
    if body.action == "review":
        await save_review(p, order, body.score, body.comment, by)
        return {"ok": True}
    return await repeat(p, row, order, body.request_id)


async def tell(p, order, text):
    """O aviso chega também a quem criou a ligação: foi o cliente que agiu, não essa pessoa."""
    people = {order.get("assignee_id"), p.user_id, *await managers(p)} - {None}
    await p.repo("notifications").insert_many([{"id": new_id(), "user_id": x, "kind": "status", "text": text, "order_id": order["id"], "read": False, "created_at": now_iso()} for x in people])


async def repeat(p, customer, order, request_id):
    """Repete os artigos ao preço de hoje. O que saiu do catálogo fica de fora e é dito."""
    if not request_id:
        raise HTTPException(422, "Pedido inválido.")
    catalog, items, skipped, now = await products_of(p, order["items"]), [], [], today(p)
    for item in order["items"]:
        product = catalog.get(item.get("product_id"))
        if item.get("shipping"):
            continue
        if not product or product.get("discontinued"):
            skipped.append(item["name"])
            continue
        items.append(ItemIn(product_id=product["id"], name=product["name"], sku=product.get("sku") or "", ean13=product.get("ean13") or "", supplier_id=product.get("supplier_id"),
                            qty=item["qty"], unit_price=price_for(product, item["qty"], now)["price"]))
    if not items:
        raise HTTPException(409, "Estes artigos já não estão disponíveis. Fale connosco.")
    if await p.repo("orders").count({"customer_id": customer["id"], "origin": "client", "created_at": {"$gte": now}}) >= 5:
        raise HTTPException(429, "Já fez vários pedidos hoje. Fale connosco para acrescentar mais.")
    contact = order.get("customer_contact")
    created = await _create_order(OrderIn(
        title=order.get("title") or "Repetição", customer_id=customer["id"], customer_contact=OrderContactIn(**contact) if contact else None, location_id=order.get("location_id"),
        items=items, request_id=request_id, status_id=next(s["id"] for s in p.tenant["statuses"] if not s["closed"]), priority_id=p.tenant["priorities"][0]["id"],
        delivery_required=order.get("delivery_required"), delivery_address=order.get("delivery_address") or "", followup=f"Repetição de {order['number']} pedida pelo cliente"), p)
    await p.repo("orders").update_one({"id": created["id"]}, {"$set": {"origin": "client"}})
    await tell(p, created, f"{customer['name']} repetiu a encomenda {order['number']}: {created['number']}. Confirme o prazo.")
    return {"ok": True, "number": created["number"], "order_id": created["id"], "skipped": skipped, "total_cents": cents(created["total"])}


async def client_pdf(p, kind, item_id, ref_id):
    await target(p, kind, item_id)
    quote = await p.repo("quotes").find_one({"id": ref_id}) if kind == "quote" and ref_id == item_id else await p.repo("quotes").find_one({"id": ref_id, "customer_id": item_id})
    record = quote or await p.repo("orders").find_one({"id": ref_id, "customer_id": item_id})
    if not record:
        not_found("Documento")
    title, record = "Orçamento" if quote else "Encomenda", (await decorate(p, [record]))[0]
    return Response(make_pdf(p.tenant, record, title), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{record["number"]}.pdf"'})


@router.get("/client-area/{kind}/{item_id}")
async def preview(kind: Literal["customer", "quote"], item_id: str, p: Principal = Depends(require("order:read"))):
    return {**await client_view(p, kind, item_id), "shareable": portals_on(p.tenant)}


@router.post("/client-area/{kind}/{item_id}")
@atomic
async def act_for_client(kind: Literal["customer", "quote"], item_id: str, body: ClientAction, p: Principal = Depends(require("order:update"))):
    return await client_act(p, kind, item_id, body, by=f"registado por {p.name}")


@router.get("/client-area/{kind}/{item_id}/pdf/{ref_id}")
async def preview_pdf(kind: Literal["customer", "quote"], item_id: str, ref_id: str, p: Principal = Depends(require("order:read"))):
    return await client_pdf(p, kind, item_id, ref_id)


@router.get("/public/client-area")
async def public_view(authorization: str | None = Header(None)):
    link, p = await visitor(authorization)
    return {**await client_view(p, link["kind"], link["ref_id"]), "expires_at": link["expires_at"]}


@router.post("/public/client-area")
@atomic
async def public_act(body: ClientAction, authorization: str | None = Header(None)):
    link, p = await visitor(authorization)
    result = await client_act(p, link["kind"], link["ref_id"], body, by="na área do cliente")
    result.pop("order_id", None)
    return result


@router.get("/public/client-area/pdf/{ref_id}")
async def public_pdf(ref_id: str, authorization: str | None = Header(None)):
    link, p = await visitor(authorization)
    return await client_pdf(p, link["kind"], link["ref_id"], ref_id)


# Avaliações --------------------------------------------------------------------------------------
async def save_review(p, order, score, comment, by):
    if not score:
        raise HTTPException(422, "Escolha de 1 a 5.")
    if not order.get("delivery_completed") or order.get("cancellation"):
        raise HTTPException(409, "Só se avalia depois da entrega.")
    if order.get("review"):
        raise HTTPException(409, "Esta encomenda já foi avaliada.")
    low = score <= policy(p.tenant)["low_score"]
    review = {"score": score, "comment": comment.strip(), "at": now_iso(), "by": by, "handled": not low}
    result = await p.repo("orders").update_one({"id": order["id"], "review": {"$exists": False}}, {"$set": {"review": review}})
    if not result.matched_count:
        raise HTTPException(409, "Esta encomenda já foi avaliada.")
    await add_event(p, order["id"], "review", f"Avaliação do cliente: {score} de 5" + (f" · {review['comment']}" if review["comment"] else ""), origin="client")
    if low:
        await tell(p, order, f"{order['number']} recebeu {score} de 5. Fale com o cliente.")
        await run_automations(p, "review_low", order, key="review")


class ReviewIn(BaseModel):
    score: int = Field(ge=1, le=5)
    comment: str = Field("", max_length=600)


@router.post("/orders/{order_id}/review", status_code=201)
@atomic
async def add_review(order_id: str, body: ReviewIn, p: Principal = Depends(require("order:update"))):
    await save_review(p, await editable_order(p, order_id), body.score, body.comment, f"registado por {p.name}")
    return {"ok": True}


@router.post("/orders/{order_id}/review/handled")
async def handle_review(order_id: str, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    if not order.get("review"):
        not_found("Avaliação")
    if not order["review"].get("handled"):
        await p.repo("orders").update_one({"id": order_id}, {"$set": {"review.handled": True, "review.handled_by": p.name}})
        await add_event(p, order_id, "review", "Avaliação baixa tratada com o cliente")
    return {"ok": True}


@router.get("/reviews")
async def reviews(p: Principal = Depends(require("order:read"))):
    rows = await p.repo("orders").find({"$and": [p.order_scope(), {"review": {"$exists": True}}]}, sort=[("review.at", -1)], limit=500)
    named = await decorate(p, [dict(r) for r in rows[:100]])
    waiting = await p.repo("orders").find({"$and": [p.order_scope(), {"review": {"$exists": False}, "delivery_completed": True, "customer_id": {"$ne": None}, "cancellation": {"$exists": False}}]},
                                          sort=[("delivered_at", -1)], limit=15)
    waiting = await decorate(p, waiting)
    scores = [r["review"]["score"] for r in rows]
    return {"average": round(sum(scores) / len(scores), 2) if scores else None, "count": len(scores), "spread": {str(n): scores.count(n) for n in range(5, 0, -1)},
            "items": [{"id": o["id"], "number": o["number"], "customer_name": o["customer_name"], **o["review"]} for o in named],
            "waiting": [{"id": o["id"], "number": o["number"], "customer_name": o["customer_name"], "delivered_at": o.get("delivered_at"), "can_edit": o["can_edit"]} for o in waiting]}


# Clientes a arrefecer ----------------------------------------------------------------------------
@router.get("/customers-cooling")
async def customers_cooling(p: Principal = Depends(require("catalog:read"))):
    if not p.can("order:read") or p.order_scope():
        forbid("Esta lista precisa de ver todas as encomendas.")
    now, groups = today(p), {}
    for order in await p.repo("orders").find({"customer_id": {"$ne": None}, "cancellation": {"$exists": False}}, limit=20000,
                                             projection={"id": 1, "customer_id": 1, "created_at": 1, "total": 1, "items.name": 1, "items.shipping": 1}):
        groups.setdefault(order["customer_id"], []).append(order)
    customers = {c["id"]: c for c in await p.repo("customers").find({"archived": {"$ne": True}}, limit=5000)}
    out = []
    for cid, rows in groups.items():
        customer, found = customers.get(cid), cooling([o["created_at"] for o in rows], now)
        if not customer or not found:
            continue
        average, habits = round(sum(cents(o.get("total")) for o in rows) / len(rows)), {}
        for order in rows:
            for item in order.get("items") or []:
                if not item.get("shipping"):
                    habits[item["name"]] = habits.get(item["name"], 0) + 1
        contact = customer.get("cooling_contact") or {}
        out.append({"id": cid, "name": customer["name"], "phone": customer.get("phone", ""), "email": customer.get("email", ""), "orders": len(rows), "average_cents": average,
                    # Quanto costuma comprar em 30 dias, ao seu próprio ritmo.
                    "monthly_cents": round(average * 30 / found["rhythm_days"]), "habits": sorted(habits, key=lambda k: -habits[k])[:3],
                    "contacted_on": contact.get("on") if contact.get("on", "") > found["last_on"] else None, "contacted_by": contact.get("by"), **found})
    return {"items": sorted(out, key=lambda r: (bool(r["contacted_on"]), -r["monthly_cents"]))}


@router.post("/customers/{customer_id}/cooling-contact")
async def cooling_contact(customer_id: str, p: Principal = Depends(require("order:update"))):
    result = await p.repo("customers").update_one({"id": customer_id}, {"$set": {"cooling_contact": {"on": today(p), "by": p.name}}})
    if not result.matched_count:
        not_found("Cliente")
    return {"ok": True}


# Reclamações e garantias -------------------------------------------------------------------------
CAUSES = ("defeito", "transporte", "engano no artigo", "falta de artigo", "atraso", "outra")
RESULTS = {"repair": "Reparado", "replace": "Substituído", "refund": "Dinheiro devolvido", "credit": "Crédito dado", "explained": "Esclarecido", "rejected": "Sem razão"}


class CaseIn(BaseModel):
    kind: Literal["complaint", "warranty"]
    order_id: str = Field(max_length=64)
    line_id: Optional[str] = Field(None, max_length=64)
    qty: float = Field(1, gt=0, le=1_000_000, allow_inf_nan=False)
    cause: Literal["defeito", "transporte", "engano no artigo", "falta de artigo", "atraso", "outra"]
    description: str = Field(min_length=1, max_length=1000)
    due: Optional[str] = Field(None, max_length=10)
    assignee_id: Optional[str] = Field(None, max_length=64)
    outside_warranty: bool = False


def warranty(order, product, tenant, now):
    """Até quando vai a garantia deste artigo nesta encomenda. Sem entrega ainda não começou."""
    months = (product or {}).get("warranty_months")
    months = policy(tenant)["warranty_months"] if months is None else months
    delivered = str(order.get("delivered_at") or "")[:10]
    until = month_add(delivered, months) if delivered and months else None
    return {"months": months, "until": until, "valid": bool(until and until >= now)}


@router.get("/orders/{order_id}/warranty")
async def order_warranty(order_id: str, p: Principal = Depends(require("order:read"))):
    order = await load_order(p, order_id)
    catalog = await products_of(p, order["items"])
    return {"number": order["number"], "items": [{"line_id": i.get("line_id"), "name": i["name"], "qty": i["qty"], **warranty(order, catalog.get(i.get("product_id")), p.tenant, today(p))}
                                                 for i in order["items"] if not i.get("shipping")]}


@router.post("/cases", status_code=201)
@atomic
async def open_case(body: CaseIn, p: Principal = Depends(require("order:note"))):
    order = await load_order(p, body.order_id)
    line = find_line(order["items"], body.line_id) if body.line_id else None
    if not body.description.strip():
        raise HTTPException(422, "Descreva o que aconteceu.")
    if body.due and not valid_date(body.due):
        raise HTTPException(422, "Indique uma data válida.")
    if line and body.qty > line["qty"]:
        raise HTTPException(422, f"Esta encomenda só tem {line['qty']:g} de {line['name']}.")
    cover = None
    if body.kind == "warranty":
        if not line:
            raise HTTPException(422, "Escolha o artigo em garantia.")
        cover = warranty(order, (await products_of(p, [line])).get(line.get("product_id")), p.tenant, today(p))
        if not cover["valid"] and not body.outside_warranty:
            raise HTTPException(409, "O artigo ainda não foi entregue." if not cover["until"] and cover["months"] else "Este artigo já não está em garantia." )
    if body.assignee_id and not any(m["user_id"] == body.assignee_id for m in await tenant_members(p.tenant_id)):
        raise HTTPException(422, "Escolha uma pessoa da equipa.")
    counter = await db.tenants.find_one_and_update({"id": p.tenant_id}, {"$inc": {"case_seq": 1}}, return_document=ReturnDocument.AFTER, **session_args())
    now = now_iso()
    row = {"id": new_id(), "number": f"REC-{counter['case_seq']:04d}", "kind": body.kind, "order_id": order["id"], "order_number": order["number"], "customer_id": order.get("customer_id"),
           "line_id": body.line_id, "item": line["name"] if line else "", "qty": body.qty if line else None, "cause": body.cause, "description": body.description.strip(),
           "due": body.due or plus(today(p), policy(p.tenant)["case_days"]), "assignee_id": body.assignee_id or order.get("assignee_id") or p.user_id, "warranty_until": (cover or {}).get("until"),
           "state": "open", "result": None, "cost_cents": 0, "created_at": now, "updated_at": now, "created_by": p.name, "history": [{"at": now, "by": p.name, "text": "Aberta"}]}
    await p.repo("cases").insert(row)
    await add_event(p, order["id"], "case", f"{row['number']} aberta: {body.cause}" + (f" · {row['item']}" if row["item"] else ""))
    await notify(p, {row["assignee_id"]}, "assigned", f"{row['number']}: {body.cause} na encomenda {order['number']}", order)
    await run_automations(p, "case", order, key=row["id"])
    return (await show_cases(p, [row]))[0]


async def show_cases(p, rows):
    names = {c["id"]: c["name"] for c in await p.repo("customers").find({"id": {"$in": [r["customer_id"] for r in rows if r.get("customer_id")]}}, projection={"id": 1, "name": 1}, limit=500)}
    team, now = {m["user_id"]: m["name"] for m in await tenant_members(p.tenant_id)}, today(p)
    return [{**{k: v for k, v in r.items() if k not in ("_id", "tenant_id")}, "customer_name": names.get(r.get("customer_id"), ""), "assignee_name": team.get(r.get("assignee_id"), ""),
             "result_name": RESULTS.get(r.get("result"), ""), "late": r["state"] != "closed" and r["due"] < now} for r in rows]


async def visible_cases(p, query, limit=300):
    rows = await p.repo("cases").find(query, sort=[("due", 1)], limit=limit)
    if p.order_scope():
        seen = {o["id"] for o in await p.repo("orders").find({"$and": [p.order_scope(), {"id": {"$in": [r["order_id"] for r in rows]}}]}, projection={"id": 1}, limit=limit)}
        rows = [r for r in rows if r["order_id"] in seen or r.get("assignee_id") == p.user_id]
    return rows


@router.get("/cases")
async def list_cases(state: Literal["", "open", "closed"] = "open", order_id: str = Query("", max_length=64), p: Principal = Depends(require("order:read"))):
    everything = await visible_cases(p, {"order_id": order_id} if order_id else {})
    rows = [r for r in everything if not state or (r["state"] == "closed") == (state == "closed")]
    causes = {}
    for row in everything:
        causes[row["cause"]] = causes.get(row["cause"], 0) + 1
    closed = [r for r in everything if r["state"] == "closed"]
    return {"items": await show_cases(p, rows), "causes": sorted(causes.items(), key=lambda x: -x[1]), "open": len(everything) - len(closed), "closed": len(closed),
            "late": sum(r["state"] != "closed" and r["due"] < today(p) for r in everything), "cost_cents": sum(r.get("cost_cents") or 0 for r in closed),
            "average_days": round(sum(between(r["created_at"], r["closed_at"]) for r in closed) / len(closed), 1) if closed else None}


class CaseUpdate(BaseModel):
    note: str = Field("", max_length=600)
    waiting: Optional[bool] = None
    due: Optional[str] = Field(None, max_length=10)
    result: Optional[Literal["repair", "replace", "refund", "credit", "explained", "rejected"]] = None
    cost_cents: int = Field(0, ge=0, le=1_000_000_000)
    reopen: bool = False
    expected_updated_at: str


@router.post("/cases/{case_id}")
@atomic
async def update_case(case_id: str, body: CaseUpdate, p: Principal = Depends(require("order:note"))):
    row = next(iter(await visible_cases(p, {"id": case_id})), None)
    if not row:
        not_found("Reclamação")
    if row["updated_at"] != body.expected_updated_at:
        raise HTTPException(409, "Esta reclamação foi alterada entretanto. Atualize a página.")
    if (row["state"] == "closed") != body.reopen:
        raise HTTPException(409, "Esta reclamação já está fechada." if row["state"] == "closed" else "Esta reclamação já está aberta.")
    if body.due and not valid_date(body.due):
        raise HTTPException(422, "Indique uma data válida.")
    if body.result and not body.note.strip():
        raise HTTPException(422, "Explique como ficou resolvido.")
    now, changes, text = now_iso(), {}, body.note.strip()
    if body.reopen:
        changes.update(state="open", result=None, closed_at=None)
        text = "Reaberta" + (f": {text}" if text else "")
    elif body.result:
        changes.update(state="closed", result=body.result, resolution=text, cost_cents=body.cost_cents, closed_at=now)
        text = f"{RESULTS[body.result]}: {text}"
    else:
        if body.waiting is not None:
            changes["state"] = "waiting" if body.waiting else "open"
            text = text or ("À espera de resposta" if body.waiting else "Retomada")
        if body.due and body.due != row["due"]:
            changes["due"] = body.due
            text = text or "Prazo alterado"
        if not text:
            raise HTTPException(422, "Escreva o que mudou.")
    result = await p.repo("cases").update_one({"id": case_id, "updated_at": row["updated_at"]}, {"$set": {**changes, "updated_at": now},
                                              "$push": {"history": {"$each": [{"at": now, "by": p.name, "text": text}], "$slice": -100}}})
    if not result.matched_count:
        raise HTTPException(409, "Esta reclamação foi alterada entretanto. Atualize a página.")
    if body.result or body.reopen:
        await add_event(p, row["order_id"], "case", f"{row['number']}: {text}")
    return {"ok": True}
