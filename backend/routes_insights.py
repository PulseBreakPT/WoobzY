"""Painel, pesquisa global, notificações e exportação."""

import csv
import io
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from authz import Principal, current_principal, forbid, require, tenant_members, DEFAULT_NOTIFY, effective_role, in_env, principal_for_user
from catalog_codes import ensure_eans
from commercial import outstanding_cents_expr, outstanding_orders_filter
from core import day, new_id, now_iso, db
from operational import risk, rules
from decision import decide
from routes_catalog import SPECS, typed
from contact_search import catalog_query, order_search_parts
from routes_orders import SORTS, _names, contact_name, decorate, load_order, order_query

router = APIRouter(prefix="/api")


def _tz(p: Principal) -> str:
    return p.tenant.get("timezone", "Europe/Lisbon")


@router.get("/dashboard")
async def dashboard(p: Principal = Depends(require("dashboard:read"))):
    orders, scope = p.repo("orders"), p.order_scope()
    today, month = day(_tz(p)), day(_tz(p))[:8] + "01"
    open_q = {**scope, "is_closed": False}
    pending_delivery = {**open_q, "delivery_completed": {"$ne": True}}
    counts = {
        "open": await orders.count(open_q),
        "late": await orders.count({**pending_delivery, "due_sort": {"$lt": today}}),
        "today": await orders.count({**pending_delivery, "due_date": today}),
        "week": await orders.count({**pending_delivery, "due_sort": {"$gte": today, "$lte": day(_tz(p), 6)}}),
        "unassigned": await orders.count({"$and":[open_q,{"assignee_id":None}]}),
        "no_due": await orders.count({**pending_delivery, "due_date": None}),
        "closed_month": await orders.count({**scope, "is_closed": True, "closed_at": {"$gte": month}}),
        "created_month": await orders.count({**scope, "created_at": {"$gte": month}}),
        "total": await orders.count(scope),
    }
    value = await orders.aggregate([{"$match": open_q}, {"$group": {"_id": None, "sum": {"$sum": "$total"}}}])
    by_status = await orders.aggregate([{"$match": scope}, {"$group": {"_id": "$status_id", "count": {"$sum": 1}}}])
    by_priority = await orders.aggregate([{"$match": open_q},
                                          {"$group": {"_id": "$priority_id", "count": {"$sum": 1}}}])
    by_assignee = await orders.aggregate([{"$match": open_q}, {"$group": {
        "_id": "$assignee_id", "open": {"$sum": 1},
        "late": {"$sum": {"$cond": [{"$and": [{"$lt": ["$due_sort", today]}, {"$ne": [{"$ifNull": ["$delivery_completed", False]}, True]}]}, 1, 0]}}}}])
    days = await orders.aggregate([
        {"$match": {**pending_delivery, "due_sort": {"$gte": today, "$lte": day(_tz(p), 6)}}},
        {"$group": {"_id": "$due_date", "count": {"$sum": 1}}}])
    per_day = {d["_id"]: d["count"] for d in days}
    members = {m["user_id"]: m["name"] for m in await tenant_members(p.tenant_id)}
    upcoming = await orders.find({**pending_delivery, "due_date": {"$ne": None}},
                                 sort=[("due_sort", 1), ("priority_rank", -1)], limit=6)
    event_q = {}
    if scope:  # quem só vê as suas encomendas só vê a atividade dessas encomendas
        visible = await orders.find(scope, projection={"id": 1}, limit=2000)
        event_q = {"order_id": {"$in": [o["id"] for o in visible]}}
    events = await p.repo("order_events").find(event_q, sort=[("at", -1)], limit=8)
    refs = await orders.find({"id": {"$in": [e["order_id"] for e in events]}},
                             projection={"id": 1, "number": 1, "title": 1})
    labels = {o["id"]: o for o in refs}
    # Evaluate a bounded working set; include blocked and undated records
    # regardless of where they would fall in the deadline ordering.
    deadline_candidates = await orders.find(pending_delivery, sort=[("due_sort", 1), ("priority_rank", -1)], limit=100)
    blocked_candidates = await orders.find({**open_q, "blocked": True}, sort=[("updated_at", 1)], limit=100)
    undated_candidates = await orders.find({**pending_delivery, "due_date": None}, sort=[("updated_at", 1)], limit=100)
    candidates = {order["id"]: order for order in deadline_candidates + blocked_candidates + undated_candidates}
    settings = rules(p.tenant)
    statuses = {status["id"]: status for status in p.tenant["statuses"]}
    risk_rows = []
    for order in candidates.values():
        r = risk(order, today, settings)
        decision = decide(order, today, settings, status=statuses.get(order.get("status_id")), priorities=p.tenant["priorities"])
        if r["level"] == "high" or decision["priority_level"] in {"critical", "urgent"}:
            risk_rows.append({"id": order["id"], "number": order["number"], "customer_id": order.get("customer_id"), "customer_contact": order.get("customer_contact"), **r, "decision": decision})
    risk_rows.sort(key=lambda row: -row["decision"]["priority_score"])
    financial = await orders.aggregate([{"$match": scope}, {"$group": {"_id": None,
        "paid_cents": {"$sum": {"$ifNull": ["$paid_cents", 0]}},
        "open_balance": {"$sum": {"$cond": [{"$eq": ["$is_closed", False]},
            {"$max": [0, outstanding_cents_expr()]}, 0]}}
    }}]) if p.can("payment:manage") else []
    if financial:
        financial[0]["open_balance"] = int(financial[0]["open_balance"])
        financial[0]["open_balance_count"] = await orders.count({**scope, **outstanding_orders_filter()})
    counts["blocked"] = await orders.count({**open_q, "blocked": True})
    counts["stale"] = await orders.count({**open_q, "updated_at": {"$lt": day(_tz(p), 1-rules(p.tenant)["stale_days"])}})
    named = await _names(p, "customers", (row["customer_id"] for row in risk_rows[:5]))
    for row in risk_rows[:5]:
        row["customer_name"] = named.get(row.pop("customer_id"), "") or contact_name(row.pop("customer_contact"))
    from cargo_runs import key_warning
    key = await key_warning(p) if p.can("settings:manage") else None
    return {"cargo_key": key, 
        "financial": financial[0] if financial else None,
        "risk_orders": risk_rows[:5],
        "today": today, "counts": counts, "open_value": round(value[0]["sum"], 2) if value else 0,
        "by_status": {s["_id"]: s["count"] for s in by_status},
        "by_priority": {s["_id"]: s["count"] for s in by_priority},
        "by_assignee": sorted(({"assignee_id": a["_id"], "name": members.get(a["_id"], "Sem responsável"),
                                "open": a["open"], "late": a["late"]} for a in by_assignee),
                              key=lambda a: -a["open"])[:8],
        "next_days": [{"date": day(_tz(p), i), "count": per_day.get(day(_tz(p), i), 0)} for i in range(7)],
        "upcoming": await decorate(p, upcoming),
        "recent": [{"id": e["id"], "order_id": e["order_id"], "text": e["text"], "user_name": e["user_name"],
                    "at": e["at"], "number": labels[e["order_id"]]["number"], "title": labels[e["order_id"]]["title"]}
                   for e in events if e["order_id"] in labels],
    }


@router.get("/search")
async def search(q: str = Query("", max_length=120), p: Principal = Depends(current_principal)):
    tokens = order_search_parts(q)
    if not tokens:
        return {"orders": [], "customers": [], "suppliers": [], "products": [], "services": []}
    result = {"orders": [], "customers": [], "suppliers": [], "products": [], "services": []}
    if p.can("order:read"):
        rows = await p.repo("orders").find({"$and": [*tokens, p.order_scope()] if p.order_scope() else tokens},
                                           sort=SORTS["due"], limit=8)
        result["orders"] = await decorate(p, rows)
    if p.can("catalog:read"):
        for key, kind, type_ in (("customers", "customers", ""), ("suppliers", "suppliers", ""),
                                 ("products", "products", "product"), ("services", "products", "service")):
            rows = await p.repo(kind).find(typed(catalog_query(kind, q), kind, type_), sort=[("name", 1)], limit=5)
            result[key] = [{k: r.get(k, "") for k in ("id", "name", "email", "phone", "sku")} for r in rows]
    return result


async def _deadline_alerts(p: Principal):
    """Cria, uma única vez por prazo, os avisos das encomendas atribuídas a quem pede."""
    today, tomorrow = day(_tz(p)), day(_tz(p), 1)
    due = db.orders.find({"tenant_id": p.tenant_id, "is_deleted": {"$ne": True}, "assignee_id": p.user_id, **p.order_scope(), "is_closed": False, "delivery_completed": {"$ne": True},
                          "due_sort": {"$lte": tomorrow}}, {"_id": 0})
    async for order in due:
        if not order.get("due_date"):
            continue
        when = "late" if order["due_date"] < today else "today" if order["due_date"] == today else "tomorrow"
        phrase = {"late": "está em atraso", "today": "termina hoje", "tomorrow": "termina amanhã"}[when]
        key = f"due:{order['id']}:{order['due_date']}:{when}"
        try:
            await p.repo("notifications").update_one({"user_id": p.user_id, "key": key}, {"$setOnInsert": {
                "id": new_id(), "kind": "deadlines", "text": f"{order['number']} {phrase}",
                "order_id": order["id"], "read": False, "created_at": now_iso()}}, upsert=True)
        except DuplicateKeyError:
            pass


async def scheduled_alerts():
    """Called periodically by the server, independently of open browser sessions."""
    from routes_people import daily_reminders
    reminded = set()
    async for user in db.users.find({"tenant_id": {"$ne": None}, **in_env()}, {"_id": 0}):
        preferences = {**DEFAULT_NOTIFY, **(user.get("notify") or {})}
        if not preferences.get("deadlines"):
            continue
        tenant = await db.tenants.find_one({"id": user["tenant_id"]}, {"_id": 0})
        if not tenant:
            continue
        p = principal_for_user(user, tenant)
        if not p.can("order:read"):
            continue
        if p.role in ("admin", "manager") and p.tenant_id not in reminded:
            reminded.add(p.tenant_id)
            await daily_reminders(p)
        await _deadline_alerts(p)
        from advanced import attention, date_age
        manager = p.role in ("admin", "manager")
        query_attention = {"is_closed":False, **p.order_scope()}
        if not manager:
            query_attention["assignee_id"] = p.user_id
        candidates = await p.repo("orders").find(query_attention,sort=[("updated_at",1)],limit=500)
        for order in candidates:
            for flag in attention(order, day(_tz(p)), rules(tenant)):
                if flag["kind"] not in ("stale","sla"):
                    continue
                revision = (order.get("stage_entered_at") or order.get("created_at")) if flag["kind"]=="sla" else order.get("updated_at")
                if manager and order.get("assignee_id") != p.user_id:
                    age = date_age(revision,day(_tz(p))) or 0
                    threshold = rules(tenant)["stage_sla"].get(order["status_id"],rules(tenant)["sla_days"]) if flag["kind"]=="sla" else rules(tenant)["stale_days"]
                    if age < threshold + rules(tenant)["escalation_days"]:
                        continue
                key=f"attention:{order['id']}:{flag['kind']}:{revision}"
                try:
                    await p.repo("notifications").update_one({"user_id":p.user_id,"key":key},{"$setOnInsert":{"id":new_id(),"kind":"deadlines","text":f"{order['number']} · {flag['reason']}","order_id":order["id"],"read":False,"created_at":now_iso()}},upsert=True)
                except DuplicateKeyError:
                    pass
        if p.role not in ("admin", "manager"):
            continue
        cutoff = day(_tz(p), -rules(tenant)["escalation_days"])
        query = {"is_closed": False, "delivery_completed": {"$ne": True}, "due_sort": {"$lte": cutoff}}
        async for order in db.orders.find({**query, "tenant_id": p.tenant_id, "is_deleted": {"$ne": True}}, {"_id": 0}):
            key = f"escalation:{order['id']}:{order.get('due_date')}"
            try:
                await p.repo("notifications").update_one({"user_id": p.user_id, "key": key}, {"$setOnInsert": {
                    "id": new_id(), "kind": "deadlines", "text": f"{order['number']} requer seguimento do gestor",
                    "order_id": order["id"], "read": False, "created_at": now_iso()}}, upsert=True)
            except DuplicateKeyError:
                pass


@router.get("/notifications")
async def notifications(p: Principal = Depends(current_principal)):
    if not p.can("order:read"):
        return {"items":[],"unread":0}
    if p.notify.get("deadlines", True):
        await _deadline_alerts(p)
    repo = p.repo("notifications")
    scope = {"user_id": p.user_id}
    if p.order_scope():
        visible = await p.repo("orders").find(p.order_scope(), projection={"id":1}, limit=5000)
        scope["order_id"] = {"$in":[o["id"] for o in visible]}
    rows = await repo.find(scope, sort=[("created_at", -1)], limit=40)
    fields = ("id", "kind", "text", "order_id", "read", "created_at")
    return {"items": [{k: n.get(k) for k in fields} for n in rows],
            "unread": await repo.count({**scope, "read": False})}


class ReadIn(BaseModel):
    ids: list[str] = Field(default_factory=list, max_length=100)
    all: bool = False


@router.post("/notifications/read")
async def mark_read(body: ReadIn, p: Principal = Depends(current_principal)):
    query = {"user_id": p.user_id, "read": False}
    if not body.all:
        query["id"] = {"$in": body.ids}
    await p.repo("notifications").update_many(query, {"$set": {"read": True}})
    return {"unread": await p.repo("notifications").count({"user_id": p.user_id, "read": False})}


def _cell(value) -> str:
    """Evita que uma folha de cálculo interprete o texto exportado como fórmula."""
    text = "" if value is None else str(value)
    return "'" + text if text[:1] in ("\t", "\r", "\n") or text.lstrip()[:1] in ("=", "+", "-", "@") else text


def _csv(filename: str, header: list, rows: list) -> Response:
    buffer = io.StringIO()
    writer = csv.writer(buffer, delimiter=";")
    writer.writerow(header)
    writer.writerows([[_cell(c) for c in row] for row in rows])
    return Response(content="\ufeff" + buffer.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


def _number(value) -> str:
    return f"{value or 0:.2f}".replace(".", ",")


PAYMENT_METHOD_LABELS = {"cash": "Numerário", "card": "Cartão", "transfer": "Transferência", "mbway": "MB Way", "multibanco": "Multibanco", "credit": "Crédito do cliente", "voucher": "Vale", "other": "Outro"}


def _money_from_cents(value: int) -> str:
    units, pennies = divmod(value, 100)
    return f"{units},{pennies:02d}"


@router.get("/orders/{order_id}/payments.csv")
async def export_payment_movements(order_id: str, p: Principal = Depends(require("payment:manage"))):
    if not p.can("order:export"):
        forbid()
    order = await load_order(p, order_id)
    number = order["number"]
    suffix = "".join(c for c in number if c.isascii() and (c.isalnum() or c in "-_"))[:32] or "encomenda"
    rows = []
    for move in order.get("payment_movements", []):
        amount = _money_from_cents(move["amount_cents"])
        refund = move["kind"] == "refund"
        purpose = "Reembolso" if refund else "Sinal" if move.get("purpose") == "deposit" else "Pagamento"
        rows.append([number, move["at"], purpose, PAYMENT_METHOD_LABELS.get(move["method"], "Outro"),
                     "0,00" if refund else amount, amount if refund else "0,00",
                     move.get("reference", ""), move.get("by", "")])
    return _csv(f"movimentos-{suffix}.csv",
        ["Encomenda", "Data e hora (UTC)", "Movimento", "Método", "Entrada (EUR)", "Saída (EUR)",
         "Referência", "Registado por"], rows)


@router.get("/export/orders.csv")
async def export_orders(q: str = Query("", max_length=120), status: str = "", priority: str = "", assignee: str = "",
                        team: str = "", customer: str = "", supplier: str = "", period: str = "",
                        due_from: str = "", due_to: str = "", location: str = "", sort: str = "due",
                        p: Principal = Depends(require("order:export"))):
    query = await order_query(p, q, status, priority, assignee, team, customer, supplier, period, due_from, due_to, location)
    rows = await decorate(p, await p.repo("orders").find(query, sort=SORTS.get(sort, SORTS["due"]), limit=5000))
    statuses = {s["id"]: s["name"] for s in p.tenant["statuses"]}
    priorities = {s["id"]: s["name"] for s in p.tenant["priorities"]}
    custom = p.tenant.get("custom_fields", [])
    header = ["Número", "Título", "Cliente", "Fornecedor", "Referência", "Estado", "Prioridade", "Responsável",
              "Prazo", "Total (EUR)", "Artigos", "Observações", "Criada em", "Atualizada em", "Fechada em",
              "Modalidade", "Entrega/levantamento concluído", "Morada de entrega", "Concluído em", "Estabelecimento", "Recebido (EUR)", "Por receber (EUR)", "Bloqueada",
              *[f["label"] for f in custom]]
    data = [[o["number"], o["title"], o["customer_name"], ", ".join(o.get("supplier_names", [])) or o["supplier_name"], o.get("reference", ""),
             statuses.get(o["status_id"], ""), priorities.get(o["priority_id"], ""), o["assignee_name"],
             o.get("due_date") or "", _number(o.get("total")),
             " | ".join(f"{i['qty']:g} × {i['name']} [SKU: {i.get('sku', '')}; EAN13: {i.get('ean13', '')}; Fornecedor: {i.get('supplier_name', '')}]" for i in o.get("items", [])), o.get("notes", ""),
             o["created_at"][:10], o["updated_at"][:10], (o.get("closed_at") or "")[:10],
             "Entrega ao cliente" if o.get("delivery_required") else "Levantamento" if o.get("delivery_required") is False else "Não definido",
             "Sim" if o.get("delivery_completed") else "Não", o.get("delivery_address", ""), o.get("delivered_at") or "", o.get("location_name", ""), _number(o["payment"]["paid_cents"]/100), _number(o["payment"]["outstanding_cents"]/100), "Sim" if o.get("blocked") else "Não",
             *[o.get("custom", {}).get(f["id"], "") for f in custom]] for o in rows]
    return _csv(f"encomendas-{day(_tz(p))}.csv", header, data)


EXPORTS = {
    "customers": ("clientes", [("Nome", "name"), ("Email", "email"), ("Telefone", "phone"), ("NIF", "tax_id"),
                               ("Morada", "address"), ("Notas", "notes")]),
    "suppliers": ("fornecedores", [("Nome", "name"), ("Contacto", "contact_person"), ("Email", "email"),
                                   ("Telefone", "phone"), ("NIF", "tax_id"), ("Morada", "address"),
                                   ("Notas", "notes")]),
    "products": ("produtos", [("Nome", "name"), ("SKU", "sku"), ("EAN13", "ean13"), ("Outros EAN13", "codes"), ("Unidade", "unit"), ("Preço (EUR)", "price"),
                              ("Notas", "notes")]),
}


@router.get("/export/{kind}.csv")
async def export_catalog(kind: str, q: Optional[str] = Query("", max_length=120),
                         type: Literal["", "product", "service"] = "",
                         p: Principal = Depends(require("catalog:export"))):
    if kind not in SPECS:
        raise HTTPException(404, "Exportação não encontrada.")
    name, columns = EXPORTS[kind]
    if kind == "products":
        await ensure_eans(p)
        name = "servicos" if type == "service" else name
    rows = await p.repo(kind).find(typed(catalog_query(kind, q), kind, type), sort=[("name", 1)], limit=5000)
    data = [[_number(r.get(key)) if key == "price" else " ".join(r.get(key) or []) if key == "codes" else r.get(key, "") for _, key in columns] for r in rows]
    return _csv(f"{name}-{day(_tz(p))}.csv", [label for label, _ in columns], data)
