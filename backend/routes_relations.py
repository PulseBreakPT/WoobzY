"""A relação com cada cliente: cronologia, preços combinados, grupos, datas, contactos a fazer, campanhas, vales e rentabilidade."""
import re
import secrets
from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from authz import Principal, forbid, not_found, require, tenant_members
from commercial import cents, payment_summary
from core import db, new_id, now_iso, valid_date
from fulfil import save_order, today
from planning import between, cooling, plan_parts, plus
from policy import euro, line_amount, policy
from uow import atomic

router = APIRouter(prefix="/api")
MARKETING = "Campanhas e novidades"


def show(day):
    return "/".join(reversed(day[:10].split("-"))) if day else ""


def first_name(customer):
    return customer.get("first_name") or customer.get("name") or ""


def fill(text, tenant, customer=None, order=None):
    """Troca {nome}, {numero}… pelos valores. O que não se sabe desaparece, para não sair um campo por preencher."""
    customer, order = customer or {}, order or {}
    owed = payment_summary(order)["outstanding_cents"] if order.get("items") is not None else 0
    values = {"nome": first_name(customer), "cliente": customer.get("name") or "", "empresa": tenant["name"], "numero": order.get("number") or "",
              "data": show(order.get("due_date")), "total": euro(cents(order.get("total"))) if order.get("number") else "", "divida": euro(owed) if owed > 0 else "",
              "artigos": ", ".join(i["name"] for i in (order.get("items") or [])[:4] if not i.get("shipping"))}
    return re.sub(r" +([.,!?])", r"\1", re.sub(r" {2,}", " ", re.sub(r"\{(\w+)\}", lambda m: values.get(m[1].lower(), m[0]), text))).strip()


async def customer_of(p, customer_id):
    row = await p.repo("customers").find_one({"id": customer_id})
    if not row:
        not_found("Cliente")
    return row


# Cronologia ------------------------------------------------------------------------------------------------------
@router.get("/customers/{customer_id}/timeline")
async def timeline(customer_id: str, p: Principal = Depends(require("catalog:read"))):
    """Tudo o que aconteceu com o cliente, do mais recente ao mais antigo, dentro do que a pessoa pode ver."""
    if not p.can("order:read"):
        forbid()
    customer, out = await customer_of(p, customer_id), []

    def add(at, kind, title, detail="", link=""):
        if at:
            out.append({"at": at, "kind": kind, "title": title, "detail": detail, "link": link})
    mine = {"$and": [p.order_scope(), {"customer_id": customer_id}]}
    orders = await p.repo("orders").find(mine, sort=[("created_at", -1)], limit=200)
    for o in orders:
        link, goods = "encomendas/" + o["id"], ", ".join(i["name"] for i in (o.get("items") or [])[:3])
        add(o["created_at"], "sale" if o.get("counter_sale") else "order", ("Venda " if o.get("counter_sale") else "Encomenda ") + o["number"], " · ".join(filter(None, [euro(cents(o.get("total"))), goods])), link)
        if o.get("cancellation"):
            add(o["cancellation"]["at"], "cancelled", f"{o['number']} cancelada", o["cancellation"]["reason"], link)
        elif o.get("delivered_at") and not o.get("counter_sale"):
            add(o["delivered_at"], "delivered", f"{o['number']} {'entregue' if o.get('delivery_required') else 'levantada'}", "", link)
        for m in o.get("payment_movements") or []:
            if not o.get("counter_sale"):
                add(m["at"], "payment", ("Pagamento de " if m["kind"] == "payment" else "Devolução de ") + euro(m["amount_cents"]), " · ".join(filter(None, [o["number"], m.get("reference")])), link)
        for r in o.get("return_movements") or []:
            add(r["at"], "return", f"Devolveu {r.get('item', 'artigos')}", " · ".join(filter(None, [o["number"], r.get("reason")])), link)
        if o.get("review"):
            add(o["review"].get("at"), "review", f"Avaliação: {o['review']['score']} em 5", o["review"].get("comment", ""), link)
    ids = [o["id"] for o in orders]
    events = await p.repo("order_events").find({"order_id": {"$in": ids}, "kind": {"$in": ["note", "approval"]}}, sort=[("at", -1)], limit=200) if ids else []
    numbers = {o["id"]: o["number"] for o in orders}
    for e in events:
        add(e["at"], e["kind"], "Nota" if e["kind"] == "note" else "Resposta do cliente", f"{numbers[e['order_id']]} · {e['text']}", "encomendas/" + e["order_id"])
    for q in await p.repo("quotes").find(mine, sort=[("created_at", -1)], limit=100):
        state = {"draft": "", "converted": " · aceite", "cancelled": " · cancelado"}.get(q["state"], "")
        add(q["created_at"], "quote", "Orçamento " + q["number"], euro(cents(q.get("total"))) + state, "encomendas/orcamentos/" + q["id"])
    for m in await p.repo("messages").find({"order_id": {"$in": ids}, "state": "sent"}, sort=[("sent_at", -1)], limit=100) if ids else []:
        add(m.get("sent_at"), "message", m["subject"], m["body"][:160], "encomendas/" + m["order_id"])
    for c in await p.repo("cases").find({"order_id": {"$in": ids}}, limit=100) if ids else []:
        add(c["created_at"], "case", "Garantia" if c["kind"] == "warranty" else "Reclamação", c.get("description", ""), "encomendas/" + c["order_id"])
    for r in await p.repo("requests").find({"customer_id": customer_id}, sort=[("created_at", -1)], limit=100):
        add(r["created_at"], "request", "Pedido " + r["number"], r["text"][:160], "encomendas/" + r["order_id"] if r.get("order_id") else "pedidos")
    for w in await p.repo("waitlist").find({"customer_id": customer_id}, limit=50):
        add(w["created_at"], "wait", "Ficou à espera de " + w["product_name"], f"{w['qty']:g} un.", "pedidos/espera")
    for f in await p.repo("follow_ups").find({"customer_id": customer_id, "state": "done"}, sort=[("done_at", -1)], limit=100):
        add(f["done_at"], "contact", "Contacto: " + f["text"][:120], f.get("note", ""))
    for c in await p.repo("campaigns").find({"recipients": {"$elemMatch": {"customer_id": customer_id, "state": "sent"}}}, limit=50):
        add(next(r["at"] for r in c["recipients"] if r["customer_id"] == customer_id), "campaign", "Campanha " + c["name"])
    for c in customer.get("consent_history") or []:
        add(c["at"], "consent", {"granted": "Autorizou", "withdrawn": "Retirou a autorização"}.get(c["status"], "Autorização por confirmar") + ": " + c["purpose"], c.get("source", ""))
    add(customer.get("created_at"), "created", "Cliente registado")
    out.sort(key=lambda x: x["at"], reverse=True)
    return {"customer": {k: customer.get(k) for k in ("id", "name", "phone", "email")}, "items": out[:300], "limited": len(out) > 300 or len(orders) == 200}


# Preços combinados -----------------------------------------------------------------------------------------------
class PriceRow(BaseModel):
    product_id: str = Field(max_length=64)
    price: float = Field(ge=0, le=1_000_000_000, allow_inf_nan=False)


class PriceGroup(BaseModel):
    id: Optional[str] = Field(None, max_length=64)
    name: str = Field(min_length=1, max_length=40)
    discount_pct: float = Field(0, ge=0, le=100, allow_inf_nan=False)
    prices: list[PriceRow] = Field(default_factory=list, max_length=200)


class PriceGroups(BaseModel):
    groups: list[PriceGroup] = Field(max_length=20)


async def check_prices(p, rows):
    ids = [r["product_id"] for r in rows]
    if len(set(ids)) != len(ids):
        raise HTTPException(422, "Há artigos repetidos na tabela de preços.")
    if ids and len(await p.repo("products").find({"id": {"$in": ids}}, projection={"id": 1}, limit=len(ids))) != len(ids):
        not_found("Artigo da tabela de preços")
    return [{"product_id": r["product_id"], "price": round(float(r["price"]), 2)} for r in rows]


@router.put("/price-groups")
async def set_price_groups(body: PriceGroups, p: Principal = Depends(require("catalog:write"))):
    known, rows = {g["id"] for g in p.tenant.get("price_groups") or []}, []
    for g in body.groups:
        rows.append({"id": g.id if g.id in known else new_id(), "name": g.name.strip(), "discount_pct": g.discount_pct, "prices": await check_prices(p, [x.model_dump() for x in g.prices])})
    if not all(r["name"] for r in rows) or len({r["name"].casefold() for r in rows}) != len(rows):
        raise HTTPException(422, "Cada grupo precisa de um nome diferente.")
    await db.tenants.update_one({"id": p.tenant_id}, {"$set": {"price_groups": rows}})
    await p.repo("customers").update_many({"price_group": {"$nin": [None, *[r["id"] for r in rows]]}}, {"$set": {"price_group": None}})
    return {"groups": rows}


# Grupos automáticos ----------------------------------------------------------------------------------------------
GROUPS = {"best": "Melhores", "regular": "Habituais", "new": "Novos", "risk": "Em risco", "occasional": "Ocasionais", "none": "Sem compras"}


def segment(rows, now, top):
    """Um cliente pertence a um só grupo. Estar em risco pesa mais do que ter sido bom."""
    if not rows:
        return "none", "Ainda não comprou."
    dates = [o["created_at"] for o in rows]
    quiet = cooling(dates, now)
    if quiet:
        return "risk", f"Comprava a cada {quiet['rhythm_days']} dias e não compra há {quiet['quiet_days']}."
    year = [o for o in rows if o["created_at"][:10] >= plus(now, -365)]
    value = sum(cents(o.get("total")) for o in year)
    if len(year) >= 2 and top and value >= top:
        return "best", f"{euro(value)} no último ano."
    if between(min(dates)[:10], now) <= 60 and len(rows) <= 2:
        return "new", f"Primeira compra a {show(min(dates))}."
    if len(year) >= 3:
        return "regular", f"{len(year)} encomendas no último ano."
    return "occasional", f"{len(rows)} {'encomenda' if len(rows) == 1 else 'encomendas'}, a última a {show(max(dates))}."


def marketing(customer):
    """Só conta a última resposta dada para esta finalidade."""
    rows = [c for c in customer.get("consent_history") or [] if c.get("purpose") == MARKETING]
    return bool(rows) and max(rows, key=lambda c: str(c["at"]))["status"] == "granted"


async def grouped(p):
    if p.order_scope():
        forbid("Os grupos precisam de ver todas as encomendas. Peça a um gestor.")
    now, groups = today(p), {}
    for o in await p.repo("orders").find({"customer_id": {"$ne": None}, "cancellation": {"$exists": False}}, projection={"customer_id": 1, "created_at": 1, "total": 1, "items.product_id": 1}, limit=20000):
        groups.setdefault(o["customer_id"], []).append(o)
    customers = await p.repo("customers").find({"archived": {"$ne": True}}, limit=5000)
    since = plus(now, -365)
    values = sorted((v for v in (sum(cents(o.get("total")) for o in groups.get(c["id"], []) if o["created_at"][:10] >= since) for c in customers) if v), reverse=True)
    top = values[max(0, round(len(values) * .2) - 1)] if len(values) >= 5 else None
    out = []
    for c in customers:
        rows = groups.get(c["id"], [])
        key, why = segment(rows, now, top)
        out.append({"id": c["id"], "name": c["name"], "phone": c.get("phone") or "", "email": c.get("email") or "", "group": key, "why": why, "orders": len(rows),
                    "total_cents": sum(cents(o.get("total")) for o in rows), "marketing": marketing(c), "quiet": (c.get("preferences") or {}).get("channel") == "none",
                    "price_group": c.get("price_group"), "bought": {i.get("product_id") for o in rows for i in o.get("items") or []}, "row": c})
    return sorted(out, key=lambda r: (-r["total_cents"], r["name"]))


@router.get("/customer-groups")
async def customer_groups(p: Principal = Depends(require("catalog:read"))):
    rows = await grouped(p)
    return {"groups": [{"id": k, "name": v, "count": sum(r["group"] == k for r in rows), "total_cents": sum(r["total_cents"] for r in rows if r["group"] == k),
                        "marketing": sum(r["group"] == k and r["marketing"] for r in rows)} for k, v in GROUPS.items()],
            "items": [{k: v for k, v in r.items() if k not in ("bought", "row")} for r in rows]}


# Contactos a fazer -----------------------------------------------------------------------------------------------
class FollowIn(BaseModel):
    customer_id: str = Field(max_length=64)
    text: str = Field(min_length=1, max_length=300)
    due: str = Field(max_length=10)
    order_id: Optional[str] = Field(None, max_length=64)
    quote_id: Optional[str] = Field(None, max_length=64)
    assignee_id: Optional[str] = Field(None, max_length=64)


async def add_follow(p, customer_id, text, due, **extra):
    if not valid_date(due):
        raise HTTPException(422, "Indique uma data válida.")
    if not text.strip():
        raise HTTPException(422, "Escreva o assunto do contacto.")
    owner = extra.pop("assignee_id", None) or p.user_id
    if not any(m["user_id"] == owner for m in await tenant_members(p.tenant_id)):
        not_found("Responsável")
    row = {"id": new_id(), "customer_id": customer_id, "text": text.strip(), "due": due, "assignee_id": owner, "state": "open", "created_at": now_iso(), "by": p.name, **extra}
    await p.repo("follow_ups").insert(row)
    return row


@router.post("/follow-ups", status_code=201)
@atomic
async def create_follow(body: FollowIn, p: Principal = Depends(require("order:update"))):
    await customer_of(p, body.customer_id)
    return {"id": (await add_follow(p, body.customer_id, body.text, body.due, order_id=body.order_id, quote_id=body.quote_id, assignee_id=body.assignee_id))["id"]}


@router.delete("/follow-ups/{follow_id}")
async def remove_follow(follow_id: str, p: Principal = Depends(require("order:update"))):
    if not await p.repo("follow_ups").remove({"id": follow_id, "state": "open"}, p.user_id):
        raise HTTPException(409, "Este contacto já foi feito ou retirado.")
    return {"ok": True}


class DoneIn(BaseModel):
    key: str = Field(min_length=3, max_length=200)
    customer_id: Optional[str] = Field(None, max_length=64)
    order_id: Optional[str] = Field(None, max_length=64)
    quote_id: Optional[str] = Field(None, max_length=64)
    title: str = Field("", max_length=300)
    note: str = Field("", max_length=600)
    minutes: int = Field(0, ge=0, le=1440)
    next_on: Optional[str] = Field(None, max_length=10)


@router.post("/agenda/done")
@atomic
async def agenda_done(body: DoneIn, p: Principal = Depends(require("order:update"))):
    """Regista o contacto feito. O assunto só volta a aparecer na nova data ou se continuar por resolver passados uns dias."""
    now, follow = now_iso(), body.key.removeprefix("follow:") if body.key.startswith("follow:") else None
    if body.next_on and (not valid_date(body.next_on) or body.next_on < today(p)):
        raise HTTPException(422, "O próximo contacto tem de ser hoje ou depois.")
    closed = {"state": "done", "done_at": now, "note": body.note.strip(), "minutes": body.minutes, "done_by": p.name}
    if follow:
        row = await p.repo("follow_ups").find_one({"id": follow, "state": "open"})
        if not row:
            raise HTTPException(409, "Este contacto já foi feito ou retirado.")
        await p.repo("follow_ups").update_one({"id": follow, "state": "open"}, {"$set": closed})
        base = {k: row.get(k) for k in ("customer_id", "order_id", "quote_id", "assignee_id", "text")}
    else:
        if body.customer_id:
            await customer_of(p, body.customer_id)
        base = {"customer_id": body.customer_id, "order_id": body.order_id, "quote_id": body.quote_id, "assignee_id": p.user_id, "text": body.title.strip() or "Contacto"}
        await p.repo("follow_ups").insert({"id": new_id(), "key": body.key, "due": today(p), "created_at": now, "by": p.name, **base, **closed})
    if body.next_on:
        if not base["customer_id"]:
            raise HTTPException(422, "Associe um cliente para marcar o próximo contacto.")
        await add_follow(p, base["customer_id"], base["text"], body.next_on, order_id=base["order_id"], quote_id=base["quote_id"], assignee_id=base["assignee_id"], after=body.key)
    return {"ok": True}


def next_date(row, now):
    """A próxima vez que a data acontece. 29 de fevereiro passa a 28 nos anos comuns."""
    if not row.get("yearly"):
        return row["date"]
    month, day = int(row["date"][5:7]), int(row["date"][8:10])
    for year in (int(now[:4]), int(now[:4]) + 1):
        try:
            value = date(year, month, day).isoformat()
        except ValueError:
            value = date(year, 2, 28).isoformat()
        if value >= now:
            return value
    return row["date"]


@router.get("/agenda")
async def agenda(mine: bool = False, p: Principal = Depends(require("order:read"))):
    """O que pede um contacto hoje, já por ordem do que é mais urgente."""
    now, out = today(p), []
    customers = {c["id"]: c for c in await p.repo("customers").find({"archived": {"$ne": True}}, limit=5000)}
    done, planned = {}, set()
    for f in await p.repo("follow_ups").find({"$or": [{"state": "open"}, {"key": {"$ne": None}, "done_at": {"$gte": plus(now, -370)}}]}, limit=5000):
        if f["state"] == "open":
            planned.add(f.get("after"))
        elif f.get("key"):
            done[f["key"]] = max(done.get(f["key"], ""), f["done_at"][:10])

    def add(key, kind, title, due, customer_id, *, detail="", text="", link="", rest=0, owner=None, name="", **ids):
        if key in planned or key in done and (not rest or between(done[key], now) < rest) or (mine and owner and owner != p.user_id):
            return
        c = customers.get(customer_id) or {}
        out.append({"key": key, "kind": kind, "title": title, "detail": detail, "due": due, "late": bool(due and due < now), "text": text, "link": link, "customer_id": customer_id if c else None,
                    "customer": c.get("name") or name, "phone": c.get("phone") or "", "email": c.get("email") or "", **ids})
    company = p.tenant["name"]
    hello = lambda c: "Olá" + (" " + first_name(c) if first_name(c) else "")  # noqa: E731
    later = []
    for f in await p.repo("follow_ups").find({"state": "open"}, sort=[("due", 1)], limit=500):
        item = dict(key="follow:" + f["id"], kind="follow", title=f["text"], due=f["due"], customer_id=f["customer_id"], owner=f["assignee_id"], order_id=f.get("order_id"), quote_id=f.get("quote_id"),
                    text=f"{hello(customers.get(f['customer_id']) or {})}. {company}", detail="Marcado por " + f["by"],
                    link="encomendas/" + f["order_id"] if f.get("order_id") else "encomendas/orcamentos/" + f["quote_id"] if f.get("quote_id") else "")
        if f["due"] <= now:
            add(item.pop("key"), item.pop("kind"), item.pop("title"), item.pop("due"), item.pop("customer_id"), **item)
        else:
            c = customers.get(f["customer_id"]) or {}
            later.append({"key": "follow:" + f["id"], "title": f["text"], "due": f["due"], "customer": c.get("name", "")})
    for c in customers.values():
        for row in c.get("dates") or []:
            on = next_date(row, now)
            if 0 <= between(now, on) <= row.get("notice_days", 0):
                birthday = "anivers" in row["label"].casefold()
                add(f"date:{c['id']}:{row['label']}:{on}", "date", row["label"], on, c["id"], detail="É hoje" if on == now else "É amanhã" if between(now, on) == 1 else f"Faltam {between(now, on)} dias",
                    text=f"{hello(c)}. " + ("Parabéns pelo seu aniversário!" if birthday else f"Aproxima-se: {row['label']}, a {show(on)}. Podemos ajudar?") + f" {company}")
    for q in await p.repo("quotes").find({"$and": [p.order_scope(), {"state": "draft"}]}, limit=1000):
        until, quiet = q.get("valid_until"), between(q["updated_at"][:10], now)
        value, link = euro(cents(q.get("total"))), "encomendas/orcamentos/" + q["id"]
        if until and 0 <= between(now, until) <= 5:
            title, detail, due = f"{q['number']} acaba {'hoje' if until == now else 'a ' + show(until)}", value, until
            text = f"{hello(customers.get(q.get('customer_id')) or {})}. A proposta {q['number']}, de {value}, é válida até {show(until)}. Podemos avançar? {company}"
        elif quiet >= 4 and not (until and until < now):
            title, detail, due = f"{q['number']} sem resposta há {quiet} dias", value, None
            text = f"{hello(customers.get(q.get('customer_id')) or {})}. Conseguiu ver a proposta {q['number']}, de {value}? Se tiver dúvidas, diga-nos. {company}"
        else:
            continue
        add("quote:" + q["id"], "quote", title, due, q.get("customer_id"), detail=detail, text=text, link=link, rest=4, owner=q.get("assignee_id"), quote_id=q["id"])
    for o in await p.repo("orders").find({"$and": [p.order_scope(), {"plan.parts": {"$exists": True}, "cancellation": {"$exists": False}}]}, limit=1000):
        part = next((x for x in plan_parts(o) if x["left_cents"]), None)
        if part and part["due"] <= plus(now, 3):
            late = between(part["due"], now)
            add(f"plan:{o['id']}:{part['id']}", "plan", f"Prestação de {euro(part['left_cents'])}", part["due"], o.get("customer_id"), detail=f"{o['number']} · " + (f"em atraso há {late} dias" if late > 0 else "vence " + ("hoje" if not late else show(part["due"]))),
                text=f"{hello(customers.get(o.get('customer_id')) or {})}. A prestação de {euro(part['left_cents'])} da encomenda {o['number']} {'venceu' if late > 0 else 'vence'} a {show(part['due'])}. {company}",
                link="encomendas/" + o["id"], rest=3, owner=o.get("assignee_id"), order_id=o["id"])
    visible = {o["id"]: o for o in await p.repo("orders").find({"$and": [p.order_scope(), {"client_pending.0": {"$exists": True}, "is_closed": False}]}, projection={"id": 1, "assignee_id": 1}, limit=500)}
    for a in await p.repo("approvals").find({"state": "waiting", "order_id": {"$in": list(visible)}}, projection={"image": 0}, limit=500):
        if between(a["created_at"][:10], now) >= 1:
            add("approval:" + a["id"], "approval", f"{a['number']}: falta resposta", None, a.get("customer_id"), detail=" ".join(a["summary"])[:200], text=a["ask"], link="encomendas/" + a["order_id"], rest=2,
                owner=visible[a["order_id"]].get("assignee_id"), order_id=a["order_id"])
    for r in await p.repo("requests").find({"state": {"$in": ["new", "waiting"]}, "reply_by": {"$lte": now}}, limit=300):
        add("request:" + r["id"], "request", f"{r['number']} por responder" if r["state"] == "new" else f"{r['number']}: voltar a contactar", r["reply_by"], r.get("customer_id"), detail=r["text"][:160], link="pedidos", rest=1,
            owner=r["assignee_id"], name=r["name"])
        if out and out[-1]["key"] == "request:" + r["id"]:
            out[-1].update(phone=r["phone"], email=r["email"], text=f"Olá {r['name']}. Sobre o seu pedido: ")
    out.sort(key=lambda x: (not x["late"], x["due"] or now, x["customer"]))
    return {"items": out, "later": later[:30]}


# Modelos de mensagem ---------------------------------------------------------------------------------------------
class Template(BaseModel):
    id: Optional[str] = Field(None, max_length=64)
    name: str = Field(min_length=1, max_length=60)
    text: str = Field(min_length=1, max_length=1200)
    event: str = Field("", max_length=20)


class Templates(BaseModel):
    items: list[Template] = Field(max_length=40)


FIELDS = {"nome", "cliente", "empresa", "numero", "data", "total", "divida", "artigos"}


@router.put("/message-templates")
async def set_templates(body: Templates, p: Principal = Depends(require("catalog:write"))):
    from messages import OWN_TEXT
    rows = []
    for t in body.items:
        unknown = {x.lower() for x in re.findall(r"\{(\w+)\}", t.text)} - FIELDS
        if unknown:
            raise HTTPException(422, f"«{t.name}»: o campo {{{sorted(unknown)[0]}}} não existe.")
        if t.event and t.event not in OWN_TEXT:
            raise HTTPException(422, "Escolha um aviso da lista.")
        rows.append({"id": t.id or new_id(), "name": t.name.strip(), "text": t.text.strip(), "event": t.event})
    events = [r["event"] for r in rows if r["event"]]
    if len(events) != len(set(events)):
        raise HTTPException(422, "Cada aviso automático só pode ter um texto.")
    if not all(r["name"] and r["text"] for r in rows):
        raise HTTPException(422, "Cada modelo precisa de nome e de texto.")
    await db.tenants.update_one({"id": p.tenant_id}, {"$set": {"message_templates": rows}})
    return {"items": rows}


@router.get("/customers/{customer_id}/messages")
async def ready_messages(customer_id: str, order_id: str = Query("", max_length=64), p: Principal = Depends(require("order:read"))):
    """Os modelos da empresa já com os dados deste cliente e desta encomenda."""
    from routes_orders import load_order
    customer = await customer_of(p, customer_id)
    order = await load_order(p, order_id) if order_id else None
    if order and order.get("customer_id") != customer_id:
        not_found("Encomenda")
    rows = [t for t in p.tenant.get("message_templates") or [] if order or not re.search(r"\{(numero|data|total|divida|artigos)\}", t["text"], re.I)]
    contact = (order or {}).get("customer_contact") or {}
    return {"items": [{"id": t["id"], "name": t["name"], "text": fill(t["text"], p.tenant, customer, order)} for t in rows],
            "customer": {"id": customer_id, "name": customer["name"], "phone": contact.get("phone") or customer.get("phone") or "", "email": contact.get("email") or customer.get("email") or ""}}


# Campanhas -------------------------------------------------------------------------------------------------------
class CampaignIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    text: str = Field(min_length=1, max_length=1200)
    groups: list[str] = Field(default_factory=list, max_length=10)
    price_group: Optional[str] = Field(None, max_length=64)
    product_id: Optional[str] = Field(None, max_length=64)
    preview: bool = False


def campaign_view(row, orders=()):
    sent = {r["customer_id"]: r["at"] for r in row["recipients"] if r["state"] == "sent"}
    after = [o for o in orders if o["customer_id"] in sent and sent[o["customer_id"]] <= o["created_at"] and between(sent[o["customer_id"]][:10], o["created_at"][:10]) <= 30]
    return {**{k: row.get(k) for k in ("id", "name", "text", "created_at", "by", "audience")}, "total": len(row["recipients"]), "sent": len(sent), "skipped": sum(r["state"] == "skipped" for r in row["recipients"]),
            "orders": len(after), "orders_cents": sum(cents(o.get("total")) for o in after)}


@router.get("/campaigns")
async def list_campaigns(p: Principal = Depends(require("catalog:write"))):
    rows = await p.repo("campaigns").find({}, sort=[("created_at", -1)], limit=50)
    orders = await p.repo("orders").find({"$and": [p.order_scope(), {"created_at": {"$gte": min(r["created_at"] for r in rows)}, "customer_id": {"$ne": None}, "cancellation": {"$exists": False}}]},
                                         projection={"customer_id": 1, "created_at": 1, "total": 1}, limit=20000) if rows else []
    return {"items": [campaign_view(r, orders) for r in rows]}


@router.post("/campaigns", status_code=201)
@atomic
async def create_campaign(body: CampaignIn, p: Principal = Depends(require("catalog:write"))):
    unknown = {x.lower() for x in re.findall(r"\{(\w+)\}", body.text)} - {"nome", "cliente", "empresa"}
    if unknown:
        raise HTTPException(422, "Numa campanha só pode usar {nome}, {cliente} e {empresa}.")
    if set(body.groups) - set(GROUPS):
        raise HTTPException(422, "Escolha grupos da lista.")
    rows = [r for r in await grouped(p) if (not body.groups or r["group"] in body.groups) and (not body.price_group or r["price_group"] == body.price_group)
            and (not body.product_id or body.product_id in r["bought"])]
    chosen = [r for r in rows if r["marketing"] and not r["quiet"] and (r["phone"] or r["email"])]
    count = {"found": len(rows), "chosen": len(chosen), "no_consent": sum(not r["marketing"] or r["quiet"] for r in rows), "no_contact": sum(r["marketing"] and not r["quiet"] and not (r["phone"] or r["email"]) for r in rows)}
    if body.preview:
        return {**count, "sample": fill(body.text, p.tenant, chosen[0]["row"]) if chosen else ""}
    if not body.name.strip() or not body.text.strip():
        raise HTTPException(422, "Dê um nome e um texto à campanha.")
    if not chosen:
        raise HTTPException(409, "Nenhum cliente deste grupo autorizou receber campanhas.")
    if len(chosen) > 500:
        raise HTTPException(409, "Cada campanha vai até 500 clientes. Escolha um grupo mais pequeno.")
    row = {"id": new_id(), "name": body.name.strip(), "text": body.text.strip(), "created_at": now_iso(), "by": p.name, "audience": [GROUPS[g] for g in body.groups] or ["Todos"],
           "recipients": [{"customer_id": r["id"], "name": r["name"], "state": "pending", "at": None} for r in chosen]}
    await p.repo("campaigns").insert(row)
    return campaign_view(row)


@router.get("/campaigns/{campaign_id}")
async def open_campaign(campaign_id: str, p: Principal = Depends(require("catalog:write"))):
    row = await p.repo("campaigns").find_one({"id": campaign_id})
    if not row:
        not_found("Campanha")
    customers = {c["id"]: c for c in await p.repo("customers").find({"id": {"$in": [r["customer_id"] for r in row["recipients"]]}}, limit=500)}
    out = []
    for r in row["recipients"]:
        c = customers.get(r["customer_id"])
        # Quem retirou a autorização depois de a campanha ser feita já não a recebe.
        state = r["state"] if r["state"] != "pending" or c and marketing(c) and (c.get("preferences") or {}).get("channel") != "none" else "blocked"
        out.append({**r, "state": state, "phone": (c or {}).get("phone") or "", "email": (c or {}).get("email") or "", "text": fill(row["text"], p.tenant, c) if c else ""})
    return {**campaign_view(row), "recipients": sorted(out, key=lambda r: (r["state"] != "pending", r["name"]))}


class SentIn(BaseModel):
    customer_id: str = Field(max_length=64)
    state: Literal["sent", "skipped"]


@router.post("/campaigns/{campaign_id}/sent")
@atomic
async def mark_sent(campaign_id: str, body: SentIn, p: Principal = Depends(require("catalog:write"))):
    view = await open_campaign(campaign_id, p)
    target = next((r for r in view["recipients"] if r["customer_id"] == body.customer_id), None)
    if not target or target["state"] == "blocked":
        raise HTTPException(409, "Este cliente não pode receber a campanha.")
    if target["state"] != "pending":
        raise HTTPException(409, "Este cliente já foi tratado.")
    await p.repo("campaigns").update_one({"id": campaign_id, "recipients.customer_id": body.customer_id}, {"$set": {"recipients.$.state": body.state, "recipients.$.at": now_iso()}})
    return {"ok": True}


# Prestações ------------------------------------------------------------------------------------------------------
class Part(BaseModel):
    due: str = Field(max_length=10)
    amount_cents: int = Field(gt=0, le=1_000_000_000_000)


class PlanIn(BaseModel):
    parts: list[Part] = Field(max_length=36)
    expected_updated_at: str


@router.put("/orders/{order_id}/plan")
@atomic
async def set_plan(order_id: str, body: PlanIn, p: Principal = Depends(require("payment:manage"))):
    """Combina as datas de pagamento. Sem prestações, a encomenda volta ao prazo normal do cliente."""
    from routes_orders import add_event, editable_order
    order = await editable_order(p, order_id)
    if order["updated_at"] != body.expected_updated_at:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")
    if order.get("cancellation"):
        raise HTTPException(409, "A encomenda está cancelada.")
    owed = payment_summary(order)["outstanding_cents"]
    parts = sorted(body.parts, key=lambda x: x.due)
    if any(not valid_date(x.due) for x in parts) or len({x.due for x in parts}) != len(parts):
        raise HTTPException(422, "Cada prestação precisa de uma data diferente.")
    if parts and sum(x.amount_cents for x in parts) != owed:
        raise HTTPException(422, f"As prestações somam {euro(sum(x.amount_cents for x in parts))}, mas faltam {euro(owed)}.")
    plan = {"base_cents": order.get("paid_cents", 0), "at": now_iso(), "by": p.name, "parts": [{"id": new_id(), "due": x.due, "amount_cents": x.amount_cents} for x in parts]} if parts else None
    await save_order(p, order, {"plan": plan})
    await add_event(p, order_id, "plan", f"Pagamento em {len(parts)} {'prestação' if len(parts) == 1 else 'prestações'}, a primeira a {show(parts[0].due)}" if parts else "Prestações retiradas")
    return {"ok": True}


# Vales e recomendações -------------------------------------------------------------------------------------------
class VoucherIn(BaseModel):
    amount_cents: int = Field(ge=100, le=1_000_000)
    customer_id: Optional[str] = Field(None, max_length=64)
    for_name: str = Field("", max_length=120)
    method: Literal["cash", "card", "transfer", "mbway", "multibanco", "other", "offer"] = "cash"
    expires_on: Optional[str] = Field(None, max_length=10)
    request_id: str = Field(min_length=16, max_length=64)


ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def voucher_state(row, now):
    if row.get("cancelled_at"):
        return "cancelled"
    return "used" if not row["balance_cents"] else "expired" if row.get("expires_on") and row["expires_on"] < now else "active"


async def new_voucher(p, amount, kind, *, customer=None, for_name="", method="offer", expires_on=None, **extra):
    row = {"id": new_id(), "code": "-".join("".join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(2)), "kind": kind, "amount_cents": amount, "balance_cents": amount,
           "customer_id": (customer or {}).get("id"), "customer_name": (customer or {}).get("name", ""), "for_name": for_name.strip(), "method": method, "expires_on": expires_on,
           "created_at": now_iso(), "by": p.name, "movements": [], **extra}
    await p.repo("vouchers").insert(row)
    return row


@router.get("/vouchers")
async def list_vouchers(p: Principal = Depends(require("order:read"))):
    rows, now = await p.repo("vouchers").find({}, sort=[("created_at", -1)], limit=300), today(p)
    out = [{**{k: v for k, v in r.items() if k not in ("tenant_id", "request_id")}, "state": voucher_state(r, now)} for r in rows]
    return {"items": out, "active_cents": sum(r["balance_cents"] for r in out if r["state"] == "active"), "referral": {k: policy(p.tenant)[k] for k in ("referral_cents", "referral_min_cents")}}


@router.post("/vouchers", status_code=201)
@atomic
async def create_voucher(body: VoucherIn, p: Principal = Depends(require("payment:manage"))):
    previous = await p.repo("vouchers").find_one({"request_id": body.request_id})
    if previous:
        return {"code": previous["code"], "id": previous["id"]}
    if body.expires_on and (not valid_date(body.expires_on) or body.expires_on < today(p)):
        raise HTTPException(422, "A validade tem de ser hoje ou depois.")
    customer = await customer_of(p, body.customer_id) if body.customer_id else None
    row = await new_voucher(p, body.amount_cents, "gift", customer=customer, for_name=body.for_name, method=body.method, expires_on=body.expires_on, request_id=body.request_id)
    return {"code": row["code"], "id": row["id"]}


@router.post("/vouchers/{voucher_id}/cancel")
@atomic
async def cancel_voucher(voucher_id: str, p: Principal = Depends(require("payment:manage"))):
    row = await p.repo("vouchers").find_one({"id": voucher_id})
    if not row or voucher_state(row, today(p)) not in ("active", "expired"):
        raise HTTPException(409, "Este vale já não pode ser anulado.")
    await p.repo("vouchers").update_one({"id": voucher_id}, {"$set": {"cancelled_at": now_iso(), "cancelled_by": p.name}})
    return {"ok": True}


async def take_voucher(p, code, limit_cents, order):
    """Usa o saldo do vale até ao valor em falta. Devolve quanto foi pago."""
    clean = re.sub(r"[^A-Z0-9]", "", code.upper())
    row = await p.repo("vouchers").find_one({"code": f"{clean[:4]}-{clean[4:]}"})
    if not row:
        raise HTTPException(422, "Não há nenhum vale com este código.")
    state = voucher_state(row, today(p))
    if state != "active":
        raise HTTPException(409, {"used": "Este vale já foi todo usado.", "expired": f"Este vale acabou a {show(row.get('expires_on'))}.", "cancelled": "Este vale foi anulado."}[state])
    amount = min(row["balance_cents"], limit_cents)
    if amount <= 0:
        raise HTTPException(409, "Não há valor por pagar.")
    done = await p.repo("vouchers").update_one({"id": row["id"], "balance_cents": row["balance_cents"]}, {"$inc": {"balance_cents": -amount}, "$push": {
        "movements": {"at": now_iso(), "by": p.name, "amount_cents": amount, "order_id": order["id"], "number": order["number"]}}})
    if not done.matched_count:
        raise HTTPException(409, "O saldo do vale mudou. Tente novamente.")
    return amount, row["code"]


class UseVoucher(BaseModel):
    code: str = Field(min_length=8, max_length=12)
    expected_updated_at: str


@router.post("/orders/{order_id}/voucher")
@atomic
async def use_voucher(order_id: str, body: UseVoucher, p: Principal = Depends(require("payment:manage"))):
    from routes_finance import record_payment
    from routes_orders import editable_order
    order = await editable_order(p, order_id)
    if order["updated_at"] != body.expected_updated_at:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")
    if order.get("cancellation"):
        raise HTTPException(409, "A encomenda está cancelada.")
    amount, code = await take_voucher(p, body.code, payment_summary(order)["outstanding_cents"], order)
    await record_payment(p, order, amount, "voucher", "Vale " + code)
    return {"ok": True, "amount_cents": amount}


async def reward_referral(p, order_id):
    """Quem trouxe um cliente novo recebe um vale quando a primeira compra dele fica entregue e paga."""
    rule = policy(p.tenant)
    if not rule["referral_cents"]:
        return
    order = await p.repo("orders").find_one({"id": order_id})
    if not order or not order.get("customer_id") or not order.get("is_closed") or order.get("cancellation") or not order.get("delivery_completed"):
        return
    pay = payment_summary(order)
    if pay["outstanding_cents"] > 0 or pay["total_cents"] < max(1, rule["referral_min_cents"]):
        return
    customer = await p.repo("customers").find_one({"id": order["customer_id"]})
    if not customer or not customer.get("referred_by") or customer.get("referral_paid"):
        return
    friend = await p.repo("customers").find_one({"id": customer["referred_by"]})
    if not friend:
        return
    await p.repo("customers").update_one({"id": customer["id"]}, {"$set": {"referral_paid": now_iso()}})
    await new_voucher(p, rule["referral_cents"], "referral", customer=friend, referred_id=customer["id"], referred_name=customer["name"], expires_on=plus(today(p), 365))


# Rentabilidade ---------------------------------------------------------------------------------------------------
def customer_value(orders, extra, vat):
    """Valores sem IVA. A margem só conta artigos com custo conhecido e diz que parte das vendas isso cobre."""
    net = known = cost = 0.0
    for o in orders:
        factor = 1 - float(o.get("discount_pct") or 0) / 100
        for i in o.get("items") or []:
            value = float(line_amount(i)) * (1 if i.get("shipping") else factor) / (1 + (vat if i.get("vat_rate") is None else i["vat_rate"]) / 100)
            net += value
            if i.get("cost") is not None and not i.get("shipping"):
                known += value
                cost += float(i["qty"]) * float(i["cost"])
    back = sum(o.get("returned_cents") or 0 for o in orders) / 100 / (1 + vat / 100)
    spent = extra.get("case_cents", 0) / 100
    left = known - cost - back - spent
    return {"orders": len(orders), "sales_cents": round(net * 100), "margin_cents": round(left * 100) if known else None, "margin_pct": round(left / known * 100, 1) if known else None,
            "covered_pct": round(known / net * 100) if net else 0, "returned_cents": round(back * 100), "case_cents": extra.get("case_cents", 0), "minutes": extra.get("minutes", 0), "contacts": extra.get("contacts", 0)}


@router.get("/analysis/customers")
async def profitability(days: Literal["90", "365", "0"] = "365", p: Principal = Depends(require("catalog:write"))):
    if p.order_scope():
        forbid("Precisa de ver todas as encomendas. Peça a um gestor.")
    since, vat = plus(today(p), -int(days)) if days != "0" else "", policy(p.tenant)["default_vat"]
    groups, owner = {}, {}
    for o in await p.repo("orders").find({"customer_id": {"$ne": None}, "cancellation": {"$exists": False}, "created_at": {"$gte": since}}, limit=20000,
                                         projection={k: 1 for k in ("id", "customer_id", "items", "discount_pct", "returned_cents")}):
        groups.setdefault(o["customer_id"], []).append(o)
        owner[o["id"]] = o["customer_id"]
    extra = {}
    for c in await p.repo("cases").find({"created_at": {"$gte": since}}, projection={"order_id": 1, "cost_cents": 1}, limit=5000):
        if c["order_id"] in owner:
            row = extra.setdefault(owner[c["order_id"]], {})
            row["case_cents"] = row.get("case_cents", 0) + (c.get("cost_cents") or 0)
    for f in await p.repo("follow_ups").find({"state": "done", "done_at": {"$gte": since}}, projection={"customer_id": 1, "minutes": 1}, limit=20000):
        row = extra.setdefault(f["customer_id"], {})
        row["minutes"], row["contacts"] = row.get("minutes", 0) + (f.get("minutes") or 0), row.get("contacts", 0) + 1
    names = {c["id"]: c["name"] for c in await p.repo("customers").find({"id": {"$in": list(groups)}}, projection={"id": 1, "name": 1}, limit=5000)}
    rows = [{"id": cid, "name": names[cid], **customer_value(orders, extra.get(cid, {}), vat)} for cid, orders in groups.items() if cid in names]
    rows.sort(key=lambda r: (-(r["margin_cents"] if r["margin_cents"] is not None else -10**12), -r["sales_cents"]))
    return {"items": rows, "sales_cents": sum(r["sales_cents"] for r in rows), "margin_cents": sum(r["margin_cents"] or 0 for r in rows)}


# Privacidade -----------------------------------------------------------------------------------------------------
class ForgetIn(BaseModel):
    confirm: str = Field(max_length=120)


@router.post("/customers/{customer_id}/anonymise")
@atomic
async def anonymise(customer_id: str, body: ForgetIn, p: Principal = Depends(require("settings:manage"))):
    """Apaga o que identifica a pessoa e mantém os números da empresa. Não se desfaz."""
    customer = await customer_of(p, customer_id)
    if body.confirm.strip().casefold() != customer["name"].strip().casefold():
        raise HTTPException(422, "Escreva o nome do cliente tal como está na ficha.")
    orders = await p.repo("orders").find({"customer_id": customer_id}, limit=20000)
    if any(not o.get("is_closed") for o in orders):
        raise HTTPException(409, "O cliente ainda tem encomendas abertas.")
    if any(payment_summary(o)["outstanding_cents"] > 0 and not o.get("cancellation") for o in orders) or customer.get("credit_cents"):
        raise HTTPException(409, "O cliente ainda tem valores por acertar. Regularize-os primeiro.")
    now, name, ids = now_iso(), "Cliente anonimizado " + customer_id[:6], [o["id"] for o in orders]
    keep = ("id", "tenant_id", "created_at", "created_by", "is_deleted")
    blank = {k: "" for k in customer if k not in keep and k != "_id"}
    await p.repo("customers").update_one({"id": customer_id}, {"$unset": blank})
    await p.repo("customers").update_one({"id": customer_id}, {"$set": {"name": name, "search": name.lower(), "archived": True, "anonymised_at": now, "updated_at": now}})
    for o in orders:
        await p.repo("orders").update_one({"id": o["id"]}, {"$set": {"customer_contact": None, "delivery_address": "", "notes": "", "custom": {}, "reference": "", "title": "Encomenda", "search": o["number"].lower(), "updated_at": now,
                                                                "items": [{k: v for k, v in i.items() if k != "details"} for i in o.get("items") or []]},
                                                                "$unset": {"review": "", "confirmation": ""}})
    await p.repo("quotes").update_many({"customer_id": customer_id}, {"$set": {"customer_contact": None, "delivery_address": "", "notes": "", "custom": {}, "title": "Orçamento", "search": "", "updated_at": now}})
    if ids:
        await p.repo("order_events").update_many({"order_id": {"$in": ids}}, {"$set": {"text": "Registo anonimizado", "reason": ""}, "$unset": {"changes": ""}})
        await p.repo("messages").update_many({"order_id": {"$in": ids}}, {"$set": {"to": "", "body": "", "state": "dismissed"}})
        await p.repo("shipments").update_many({"order_id": {"$in": ids}}, {"$set": {"instructions": "", "address": "", "proof": None}})
        await p.repo("cases").update_many({"order_id": {"$in": ids}}, {"$set": {"description": "", "note": ""}})
        await p.repo("approvals").update_many({"order_id": {"$in": ids}}, {"$set": {"image": "", "note": "", "ask": "", "summary": [], "who": "", "answer": None}})
        await p.repo("photos").update_many({"order_id": {"$in": ids}}, {"$set": {"image": "", "caption": "", "is_deleted": True}})
        await p.repo("payment_requests").update_many({"order_id": {"$in": ids}}, {"$set": {"phone": ""}})
    await p.repo("requests").update_many({"customer_id": customer_id}, {"$set": {"name": name, "phone": "", "email": "", "text": "Pedido anonimizado", "history": []}})
    await p.repo("waitlist").update_many({"customer_id": customer_id}, {"$set": {"name": name, "phone": "", "email": "", "note": "", "state": "cancelled"}})
    await p.repo("follow_ups").update_many({"customer_id": customer_id}, {"$set": {"text": "Contacto", "note": "", "state": "done", "done_at": now}})
    await p.repo("vouchers").update_many({"customer_id": customer_id}, {"$set": {"customer_name": name, "for_name": ""}})
    await p.repo("vouchers").update_many({"referred_id": customer_id}, {"$set": {"referred_name": name}})
    await p.repo("campaigns").update_many({"recipients.customer_id": customer_id}, {"$set": {"recipients.$.name": name}})
    await p.repo("security_events").insert({"id": new_id(), "kind": "customer", "text": f"Dados pessoais apagados: {name}", "user_name": p.name, "at": now})
    return {"ok": True, "name": name}
