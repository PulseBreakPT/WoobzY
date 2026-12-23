"""O que depende da resposta do cliente. O cliente responde por telefone, email ou em pessoa; quem regista é o funcionário."""
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from authz import Principal, not_found, require
from commercial import cents
from core import new_id, now_iso, valid_date
from fulfil import find_line, fresh_or_409, lines_of, products_of, r3, today
from policy import euro, order_amount
from routes_orders import ItemIn, OrderIn, add_event, contact_name, editable_order, load_order, update_order
from routes_requests import PHOTO_LIMIT, image
from uow import atomic

router = APIRouter(prefix="/api")
KINDS = {"change": "Alteração", "substitute": "Artigo substituto", "proof": "Prova", "authorization": "Autorização da empresa"}
CHANNELS = {"phone": "telefone", "email": "email", "whatsapp": "WhatsApp", "presence": "em pessoa", "other": "outro meio"}


def show(day):
    return "/".join(reversed(day.split("-"))) if day else "sem data"


class LineChange(BaseModel):
    line_id: str = Field(max_length=64)
    qty: Optional[float] = Field(None, gt=0, le=1_000_000, allow_inf_nan=False)
    unit_price: Optional[float] = Field(None, ge=0, le=1_000_000_000, allow_inf_nan=False)


class ApprovalIn(BaseModel):
    kind: Literal["change", "substitute", "proof"]
    lines: list[LineChange] = Field(default_factory=list, max_length=100)
    due_date: Optional[str] = Field(None, max_length=10)
    line_id: Optional[str] = Field(None, max_length=64)
    product_id: Optional[str] = Field(None, max_length=64)
    unit_price: Optional[float] = Field(None, ge=0, le=1_000_000_000, allow_inf_nan=False)
    image: str = Field("", max_length=PHOTO_LIMIT)
    note: str = Field("", max_length=600)
    expected_updated_at: str


def pending_of(rows):
    """Falta resposta enquanto houver uma pergunta em aberto. Uma prova recusada continua a travar até outra ser aceite."""
    waiting = [KINDS[r["kind"]].lower() for r in rows if r["state"] == "waiting"]
    proofs = sorted((r for r in rows if r["kind"] == "proof" and r["state"] != "withdrawn"), key=lambda r: r["created_at"])
    if proofs and proofs[-1]["state"] == "refused":
        waiting.append("nova prova")
    return list(dict.fromkeys(waiting))


async def refresh_pending(p, order_id):
    rows = await p.repo("approvals").find({"order_id": order_id}, projection={"image": 0}, limit=200)
    now = now_iso()
    await p.repo("orders").update_one({"id": order_id}, {"$set": {"client_pending": pending_of(rows), "updated_at": now}})
    return now


def approval_view(row):
    return {**{k: row.get(k) for k in ("id", "order_id", "number", "kind", "state", "summary", "ask", "note", "created_at", "by", "answer", "who")},
            "label": KINDS[row["kind"]], "has_image": bool(row.get("image"))}


async def add_approval(p, order, kind, proposal, summary, ask, *, note="", picture="", who=""):
    row = {"id": new_id(), "order_id": order["id"], "number": order["number"], "customer_id": order.get("customer_id"), "kind": kind, "state": "waiting", "proposal": proposal,
           "summary": summary, "ask": ask, "note": note.strip(), "image": picture, "who": who, "created_at": now_iso(), "by": p.name}
    await p.repo("approvals").insert(row)
    await refresh_pending(p, order["id"])
    await add_event(p, order["id"], "approval", f"{KINDS[kind]} à espera do cliente: {' '.join(summary)}")
    return row


def money(value):
    return euro(cents(value))


@router.post("/orders/{order_id}/approvals", status_code=201)
@atomic
async def ask_client(order_id: str, body: ApprovalIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    if order.get("is_closed"):
        raise HTTPException(409, "A encomenda está fechada.")
    if body.kind != "proof" and await p.repo("approvals").count({"order_id": order_id, "kind": {"$in": ["change", "substitute"]}, "state": "waiting"}):
        raise HTTPException(409, "Já há uma alteração à espera de resposta. Registe-a primeiro.")
    items, number, summary, picture = lines_of(order), order["number"], [], ""
    if body.kind == "change":
        changes = []
        for line in body.lines:
            item = find_line(items, line.line_id)
            new = {"line_id": line.line_id}
            if line.qty is not None and line.qty != item["qty"]:
                floor = max(item["received_qty"] if not item.get("service") else 0, item["delivered_qty"])
                if line.qty < floor:
                    raise HTTPException(409, f"{item['name']}: já há {floor:g} tratadas. A quantidade não pode ser menor.")
                new["qty"] = r3(line.qty)
                summary.append(f"{item['name']}: {item['qty']:g} → {line.qty:g} un.")
            if line.unit_price is not None and round(line.unit_price, 2) != round(item["unit_price"], 2):
                new["unit_price"] = round(line.unit_price, 2)
                summary.append(f"{item['name']}: {money(item['unit_price'])} → {money(line.unit_price)}.")
            if len(new) > 1:
                changes.append(new)
        if body.due_date and not valid_date(body.due_date):
            raise HTTPException(422, "Indique uma data válida.")
        due = body.due_date if body.due_date and body.due_date != order.get("due_date") else None
        if due:
            summary.append(f"Data: {show(order.get('due_date'))} → {show(due)}.")
        if not summary:
            raise HTTPException(422, "Indique pelo menos uma alteração.")
        proposal = {"lines": changes, "due_date": due}
        merged = [{**i, **next((c for c in changes if c["line_id"] == i["line_id"]), {})} for i in items]
        total = cents(order_amount(merged, order.get("discount_pct")))
        if total != cents(order.get("total")):
            summary.append(f"Total: {money(order.get('total'))} → {euro(total)}.")
        ask = f"Precisamos da sua confirmação para alterar a encomenda {number}:\n" + "\n".join("• " + s for s in summary)
    elif body.kind == "substitute":
        item = find_line(items, body.line_id or "")
        product = await p.repo("products").find_one({"id": body.product_id or "", "discontinued": {"$ne": True}})
        if not product:
            raise HTTPException(422, "Escolha o artigo que propõe.")
        if product["id"] == item.get("product_id"):
            raise HTTPException(422, "Escolha um artigo diferente do atual.")
        if item["delivered_qty"] or item["received_qty"] and not item.get("service"):
            raise HTTPException(409, "Este artigo já chegou. Registe uma troca em vez de propor um substituto.")
        price = round(body.unit_price if body.unit_price is not None else float(product.get("price") or 0), 2)
        proposal = {"line_id": item["line_id"], "product_id": product["id"], "unit_price": price}
        summary = [f"{item['name']} ({money(item['unit_price'])}) → {product['name']} ({money(price)})."]
        ask = f"Na encomenda {number}, o artigo «{item['name']}» não está disponível. Propomos «{product['name']}» por {money(price)}. Aceita a troca?"
    else:
        picture = image(body.image)
        if body.line_id:
            find_line(items, body.line_id)
        proposal = {"line_id": body.line_id}
        name = next((i["name"] for i in items if i["line_id"] == body.line_id), "")
        summary = [f"Prova de {name}." if name else "Prova enviada."]
        ask = f"Enviamos a prova da encomenda {number}" + (f" ({name})" if name else "") + ". Só avançamos depois de nos confirmar que está tudo certo."
    if body.note.strip():
        ask += "\n" + body.note.strip()
    row = await add_approval(p, order, body.kind, proposal, summary, ask + f"\n\n{p.tenant['name']}", note=body.note, picture=picture)
    return approval_view(row)


class AnswerIn(BaseModel):
    state: Literal["accepted", "refused", "withdrawn"]
    channel: Literal["phone", "email", "whatsapp", "presence", "other"] = "phone"
    who: str = Field("", max_length=120)
    note: str = Field("", max_length=600)


def rebuild(order, items):
    """A mesma encomenda com outras linhas: passa pelas validações de uma edição normal."""
    fields = ("location_id", "title", "customer_id", "customer_contact", "supplier_id", "status_id", "priority_id", "assignee_id", "due_date", "delivery_from", "delivery_to",
              "delivery_required", "delivery_completed", "commercial_commitment", "discount_pct")
    keep = tuple(ItemIn.model_fields)
    return OrderIn(**{k: order.get(k) for k in fields}, reference=order.get("reference") or "", delivery_address=order.get("delivery_address") or "", notes=order.get("notes") or "",
                   custom=order.get("custom") or {}, expected_updated_at=order["updated_at"], followup="Alteração aceite pelo cliente",
                   items=[ItemIn(**{k: i[k] for k in keep if i.get(k) is not None}) for i in items])


@router.post("/approvals/{approval_id}/answer")
@atomic
async def answer(approval_id: str, body: AnswerIn, p: Principal = Depends(require("order:update"))):
    row = await p.repo("approvals").find_one({"id": approval_id})
    if not row:
        not_found("Pergunta ao cliente")
    order, note, who = await editable_order(p, row["order_id"]), body.note.strip(), body.who.strip()
    if row["state"] != "waiting":
        raise HTTPException(409, "Esta resposta já foi registada.")
    if order.get("is_closed") and body.state != "withdrawn":
        raise HTTPException(409, "A encomenda está fechada.")
    if body.state == "refused" and row["kind"] == "proof" and not note:
        raise HTTPException(422, "Escreva o que o cliente quer mudar na prova.")
    if row["kind"] == "authorization" and body.state == "accepted" and not who:
        raise HTTPException(422, "Indique quem autorizou.")
    if body.state == "accepted" and row["kind"] in ("change", "substitute"):
        await apply_proposal(p, order, row)
    result = {"channel": body.channel, "who": who, "note": note, "at": now_iso(), "by": p.name}
    done = await p.repo("approvals").update_one({"id": approval_id, "state": "waiting"}, {"$set": {"state": body.state, "answer": result}})
    if not done.matched_count:
        raise HTTPException(409, "Esta resposta já foi registada.")
    await refresh_pending(p, order["id"])
    if body.state != "refused":
        from routes_shipments import after_reception
        await after_reception(p, await load_order(p, order["id"]))
    word = {"accepted": "aceite", "refused": "recusada", "withdrawn": "retirada"}[body.state]
    how = f" por {CHANNELS[body.channel]}" if body.channel != "presence" else " em pessoa"
    text = f"{KINDS[row['kind']]}: resposta «{word}»" + ("" if body.state == "withdrawn" else how) + (f", {who}" if who else "") + (f". {note}" if note else "")
    await add_event(p, order["id"], "approval", text)
    return {"ok": True}


async def apply_proposal(p, order, row):
    items, wish = lines_of(order), row["proposal"]
    if row["kind"] == "change":
        for change in wish["lines"]:
            find_line(items, change["line_id"]).update({k: v for k, v in change.items() if k != "line_id"})
        target = {**order, "due_date": wish.get("due_date") or order.get("due_date")}
    else:
        item = find_line(items, wish["line_id"])
        product = (await products_of(p, [{"product_id": wish["product_id"]}])).get(wish["product_id"])
        if not product or product.get("discontinued"):
            raise HTTPException(409, "O artigo proposto já não está à venda. Retire esta proposta e faça outra.")
        items[items.index(item)] = {"product_id": product["id"], "name": product["name"], "sku": product.get("sku") or "", "ean13": product.get("ean13") or "",
                                    "supplier_id": product.get("supplier_id"), "qty": item["qty"], "unit_price": wish["unit_price"], "discount_pct": item.get("discount_pct") or 0}
        target = order
    await update_order(order["id"], rebuild(target, items), p)


@router.get("/approvals")
async def list_approvals(state: Literal["waiting", "answered"] = "waiting", order_id: str = Query("", max_length=64), p: Principal = Depends(require("order:read"))):
    if order_id:
        await load_order(p, order_id)
    query = {"state": "waiting"} if state == "waiting" else {"state": {"$ne": "waiting"}}
    rows = await p.repo("approvals").find({"order_id": order_id} if order_id else query, projection={} if order_id else {"image": 0}, sort=[("created_at", -1)], limit=200)
    orders = {o["id"]: o for o in await p.repo("orders").find({"$and": [p.order_scope(), {"id": {"$in": list({r["order_id"] for r in rows})}}]},
                                                                projection={"id": 1, "customer_id": 1, "customer_contact": 1, "due_date": 1}, limit=200)}
    customers = {c["id"]: c for c in await p.repo("customers").find({"id": {"$in": [o.get("customer_id") for o in orders.values()]}}, projection={"id": 1, "name": 1, "phone": 1, "email": 1}, limit=200)}
    out = []
    for row in rows:
        order = orders.get(row["order_id"])
        if order:
            contact, customer = order.get("customer_contact") or {}, customers.get(order.get("customer_id")) or {}
            out.append({**approval_view(row), "image": row.get("image") if order_id else None, "customer": customer.get("name") or contact_name(contact),
                        "phone": contact.get("phone") or customer.get("phone") or "", "email": contact.get("email") or customer.get("email") or ""})
    return {"items": out}


# Quem pode pedir e quem autoriza dentro da empresa cliente -------------------------------------------------------
def same_person(contact, row):
    digits = lambda v: "".join(c for c in str(v or "") if c.isdigit())[-9:]  # noqa: E731
    if contact.get("email") and (contact["email"].casefold() == (row.get("email") or "").casefold()):
        return True
    if digits(contact.get("phone")) and digits(contact.get("phone")) == digits(row.get("phone")):
        return True
    name = " ".join(filter(None, (contact.get("first_name"), contact.get("last_name")))).casefold()
    return bool(name) and name == (row.get("name") or "").casefold()


def needs_authorization(order, customer):
    """Devolve o motivo e quem pode autorizar, ou nada quando a pessoa pode pedir este valor."""
    people = customer.get("contacts") or []
    who = next((x for x in people if same_person(order.get("customer_contact") or {}, x)), None)
    if not customer.get("is_company") or not who or who.get("approves"):
        return None
    names = [x["name"] for x in people if x.get("approves")]
    total, ceiling = cents(order.get("total")), who.get("limit_cents")
    if who.get("orders") is False:
        reason = f"{who['name']} não pode fazer pedidos em nome da empresa."
    elif ceiling is not None and total > ceiling:
        reason = f"{who['name']} pode pedir até {euro(ceiling)} e o total é {euro(total)}."
    else:
        return None
    return {"reason": reason, "names": names, "total": total}


async def sync_authorization(p, order_id):
    """Corre depois de criar ou alterar: pede autorização quando passa o limite e deixa de a pedir quando já não é precisa."""
    order = await p.repo("orders").find_one({"id": order_id})
    if not order or not order.get("customer_id") or order.get("is_closed"):
        return
    customer = await p.repo("customers").find_one({"id": order["customer_id"]}, projection={"contacts": 1, "is_company": 1})
    need = needs_authorization(order, customer or {})
    rows = await p.repo("approvals").find({"order_id": order_id, "kind": "authorization"}, sort=[("created_at", -1)], limit=50)
    waiting = next((r for r in rows if r["state"] == "waiting"), None)
    if need and any(r["state"] == "accepted" and r["proposal"]["total"] >= need["total"] for r in rows):
        need = None
    if waiting and (not need or waiting["proposal"]["total"] != need["total"]):
        await p.repo("approvals").update_one({"id": waiting["id"]}, {"$set": {"state": "withdrawn", "answer": {"at": now_iso(), "by": p.name, "note": "A encomenda mudou", "who": "", "channel": "other"}}})
        waiting = None
        if not need:
            await refresh_pending(p, order_id)
    if need and not waiting:
        names = " ou ".join(need["names"])
        await add_approval(p, order, "authorization", {"total": need["total"]}, [need["reason"], f"Pode autorizar: {names}." if names else "Registe quem autorizou."],
                           f"A encomenda {order['number']}, no valor de {euro(need['total'])}, precisa da sua autorização. {need['reason']} Podemos avançar?\n\n{p.tenant['name']}", who=names)


async def withdraw_all(p, order_id, reason):
    await p.repo("approvals").update_many({"order_id": order_id, "state": "waiting"}, {"$set": {"state": "withdrawn", "answer": {"at": now_iso(), "by": p.name, "note": reason, "who": "", "channel": "other"}}})


# Verificação antes de entregar -----------------------------------------------------------------------------------
class Scan(BaseModel):
    line_id: str = Field(max_length=64)
    qty: float = Field(ge=0, le=1_000_000, allow_inf_nan=False)
    manual: bool = False


class CheckIn(BaseModel):
    scans: list[Scan] = Field(max_length=100)
    expected_updated_at: str


def check_signature(row):
    return sorted([[x["line_id"], x["qty"]] for x in row["lines"]])


def check_missing(row, order):
    """Vazio quando a entrega foi conferida tal como está agora."""
    services = {i["line_id"] for i in lines_of(order) if i.get("service") or i.get("shipping")}
    if not [x for x in row["lines"] if x["line_id"] not in services]:
        return ""
    check = row.get("check") or {}
    return "" if check.get("ok") and check.get("lines") == check_signature(row) else "Confira os artigos pelo código de barras antes de avançar."


@router.post("/shipments/{shipment_id}/check")
@atomic
async def check_shipment(shipment_id: str, body: CheckIn, p: Principal = Depends(require("order:update"))):
    from routes_shipments import load_shipment, save_shipment
    row, order = await load_shipment(p, shipment_id, act=True)
    if body.expected_updated_at != row["updated_at"]:
        raise HTTPException(409, "Esta entrega foi alterada entretanto. Atualize a página.")
    if row["state"] not in ("scheduled", "preparing", "ready"):
        raise HTTPException(409, "Só pode conferir antes de sair.")
    services = {i["line_id"] for i in lines_of(order) if i.get("service") or i.get("shipping")}
    wanted, seen = {x["line_id"]: x for x in row["lines"] if x["line_id"] not in services}, {}
    for scan in body.scans:
        if scan.line_id not in wanted:
            raise HTTPException(409, "Leu um artigo que não faz parte desta entrega.")
        seen[scan.line_id] = r3(seen.get(scan.line_id, 0) + scan.qty)
    problems = [f"{line['name']}: {'faltam' if seen.get(lid, 0) < line['qty'] else 'há a mais'} {abs(r3(line['qty'] - seen.get(lid, 0))):g}." for lid, line in wanted.items() if seen.get(lid, 0) != line["qty"]]
    if problems:
        raise HTTPException(409, "Ainda não confere. " + " ".join(problems[:6]))
    manual = sum(s.manual for s in body.scans)
    saved = await save_shipment(p, row, {"check": {"ok": True, "lines": check_signature(row), "at": now_iso(), "by": p.name, "manual": manual, "on": today(p)}})
    await add_event(p, order["id"], "shipment", f"{row['number']}: artigos conferidos" + (f", {manual} sem leitura do código" if manual else " pelo código de barras"))
    return {"ok": True, "updated_at": saved["updated_at"]}
