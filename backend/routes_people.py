"""Clientes, disponibilidade da equipa, regras da empresa e avisos que atravessam os módulos."""
from datetime import date, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from authz import Principal, in_env, not_found, require, tenant_members
from core import db, new_id, now_iso, valid_date
from fulfil import today
from inventory import SCALE
from messages import queue_message
from operational import workload
from planning import STAGES, aging, dunning_stage
from policy import VAT_RATES, absence, euro, lapsed, policy, receivable, stand_in
from routes_orders import add_event, notify
from uow import atomic, session_args, stock_enabled

router = APIRouter(prefix="/api")
MONEY = {"total": 1, "paid_cents": 1, "returned_cents": 1, "delivered_at": 1, "created_at": 1, "id": 1, "number": 1, "customer_id": 1, "plan": 1}


# Clientes ----------------------------------------------------------------------------------------------
async def customer_orders(p, customer_id, **extra):
    """O crédito é da empresa inteira: conta todas as encomendas, não só as que a pessoa vê."""
    return await p.repo("orders").find({"customer_id": customer_id, "cancellation": {"$exists": False}, **extra}, limit=5000)


async def customer_finance(p, customer_id):
    customer = await p.repo("customers").find_one({"id": customer_id})
    if not customer:
        return None
    owed = receivable(await customer_orders(p, customer_id), customer.get("payment_terms_days"), today(p))
    ceiling, rule = customer.get("credit_limit_cents"), policy(p.tenant)
    warning = ""
    if owed["overdue_cents"]:
        warning = "overdue"
    if ceiling is not None and owed["outstanding_cents"] >= ceiling * rule["credit_warning_pct"] / 100:
        warning = "limit" if owed["outstanding_cents"] < ceiling else "exceeded"
    result = {"warning": warning, "discount_pct": customer.get("discount_pct") or 0, "deposit_pct": customer.get("deposit_pct"),
              "payment_terms_days": customer.get("payment_terms_days"), "preferences": customer.get("preferences") or {},
              "addresses": customer.get("addresses") or []}
    if p.can("payment:manage"):
        result.update(owed, credit_limit_cents=ceiling, credit_cents=customer.get("credit_cents", 0))
    return result


@router.get("/customers/{customer_id}/summary")
async def customer_summary(customer_id: str, p: Principal = Depends(require("catalog:read"))):
    finance = await customer_finance(p, customer_id)
    if finance is None:
        not_found("Cliente")
    if not p.can("order:read"):
        return {"finance": finance}
    rows = await p.repo("orders").find({"$and": [p.order_scope(), {"customer_id": customer_id, "cancellation": {"$exists": False}}]},
                                       sort=[("created_at", -1)], limit=2000)
    habits, returned = {}, 0
    for order in rows:
        for item in order.get("items") or []:
            if not item.get("shipping"):
                row = habits.setdefault(item.get("product_id") or item["name"], {"name": item["name"], "times": 0, "qty": 0})
                row["times"] += 1
                row["qty"] = round(row["qty"] + item["qty"], 3)
            returned += item.get("returned_qty") or 0
    last = rows[0] if rows else None
    customer = await p.repo("customers").find_one({"id": customer_id})
    return {"finance": finance, "orders": len(rows), "total": round(sum(o.get("total") or 0 for o in rows) - sum(o.get("returned_cents") or 0 for o in rows) / 100, 2),
            "returned_qty": returned, "last": last and {"id": last["id"], "number": last["number"], "at": last["created_at"]},
            "habits": sorted(habits.values(), key=lambda h: (-h["times"], -h["qty"]))[:5],
            "quiet": lapsed([o.get("created_at") for o in rows], today(p)),
            "credit": [{k: m.get(k) for k in ("at", "amount_cents", "reason", "by")} for m in reversed(customer.get("credit_movements") or [])][:20] if p.can("payment:manage") else []}


class ArchiveIn(BaseModel):
    archived: bool


@router.post("/{kind}/{item_id}/archive")
async def archive(kind: Literal["customers", "suppliers", "products"], item_id: str, body: ArchiveIn, p: Principal = Depends(require("catalog:write"))):
    flag = "discontinued" if kind == "products" else "archived"
    if body.archived and kind == "suppliers" and await p.repo("purchases").count({"supplier_id": item_id, "state": {"$in": ["draft", "sent", "confirmed", "partial"]}}):
        raise HTTPException(409, "Há compras em curso a este fornecedor.")
    result = await p.repo(kind).update_one({"id": item_id}, {"$set": {flag: body.archived, "updated_at": now_iso()}})
    if not result.matched_count:
        not_found("Registo")
    return {"ok": True}


class MergeCustomer(BaseModel):
    source_id: str = Field(max_length=64)


@router.post("/customers/{customer_id}/merge")
@atomic
async def merge_customer(customer_id: str, body: MergeCustomer, p: Principal = Depends(require("catalog:delete"))):
    repo = p.repo("customers")
    keep, other = await repo.find_one({"id": customer_id}), await repo.find_one({"id": body.source_id})
    if not keep or not other or keep["id"] == other["id"]:
        raise HTTPException(422, "Escolha dois clientes diferentes.")
    if keep.get("merged_into") or other.get("merged_into"):
        raise HTTPException(409, "Um destes registos já foi junto a outro.")
    changes = {key: other[key] for key in ("email", "phone", "tax_id", "address", "payment_terms_days", "credit_limit_cents", "discount_pct", "deposit_pct", "preferences", "price_group", "referred_by")
               if other.get(key) not in (None, "", {}) and keep.get(key) in (None, "", {})}
    known = {a["address"] for a in keep.get("addresses") or []}
    extra = [{**a, "primary": False} for a in other.get("addresses") or [] if a["address"] not in known]
    if not other.get("addresses") and other.get("address") and other["address"] not in known | {keep.get("address")}:
        extra.append({"label": other["name"][:40], "address": other["address"], "instructions": "", "primary": False})
    if extra:
        base = keep.get("addresses") or ([{"label": "Principal", "address": keep["address"], "instructions": "", "primary": True}] if keep.get("address") else [])
        changes["addresses"] = [*base, *extra][:20]
    if keep.get("is_company"):
        changes["contacts"] = [*(keep.get("contacts") or []), *(other.get("contacts") or [])][:20]
    for key, field in (("prices", "product_id"), ("dates", "label")):
        own = keep.get(key) or []
        changes[key] = [*own, *[x for x in other.get(key) or [] if x[field] not in {y[field] for y in own}]]
    if changes.get("referred_by", keep.get("referred_by")) in (keep["id"], other["id"]):
        changes["referred_by"] = None
    changes["credit_cents"] = keep.get("credit_cents", 0) + other.get("credit_cents", 0)
    changes["credit_movements"] = [*(other.get("credit_movements") or []), *(keep.get("credit_movements") or [])][-200:]
    if other.get("notes"):
        changes["notes"] = "\n".join(filter(None, [keep.get("notes"), other["notes"]]))[:1000]
    # Um consentimento retirado num dos registos não pode reaparecer por causa da junção.
    changes["consent_history"] = sorted([*(keep.get("consent_history") or []), *(other.get("consent_history") or [])], key=lambda c: str(c.get("at", "")))
    changes["search"] = f"{keep.get('search', '')} {other.get('search', '')}"[:3000]
    now = now_iso()
    for name in ("orders", "quotes"):
        await p.repo(name).update_many({"customer_id": other["id"]}, {"$set": {"customer_id": keep["id"], "updated_at": now}})
    for name in ("requests", "waitlist", "follow_ups", "vouchers", "approvals"):
        await p.repo(name).update_many({"customer_id": other["id"]}, {"$set": {"customer_id": keep["id"]}})
    await p.repo("customers").update_many({"referred_by": other["id"]}, {"$set": {"referred_by": keep["id"]}})
    await repo.update_one({"id": keep["id"]}, {"$set": {**changes, "updated_at": now}})
    await repo.update_one({"id": other["id"]}, {"$set": {"archived": True, "merged_into": keep["id"], "credit_cents": 0, "updated_at": now}})
    await p.repo("security_events").insert({"id": new_id(), "kind": "customer", "text": f"Clientes juntos: {other['name']} → {keep['name']}", "user_name": p.name, "at": now})
    return {"ok": True}


@router.get("/products/{product_id}/history")
async def price_history(product_id: str, p: Principal = Depends(require("catalog:write"))):
    row = await p.repo("products").find_one({"id": product_id}, projection={"price_history": 1})
    if not row:
        not_found("Produto")
    return {"items": list(reversed(row.get("price_history") or []))}


@router.get("/product-categories")
async def categories(p: Principal = Depends(require("catalog:read"))):
    rows = await p.repo("products").aggregate([{"$match": {"category": {"$nin": [None, ""]}}}, {"$group": {"_id": "$category", "count": {"$sum": 1}}}, {"$sort": {"_id": 1}}])
    return {"items": [{"name": r["_id"], "count": r["count"]} for r in rows]}


# Regras da empresa ----------------------------------------------------------------------------------------
class Limits(BaseModel):
    discount_pct: Optional[float] = Field(None, ge=0, le=100)
    refund_cents: Optional[int] = Field(None, ge=0, le=1_000_000_000_000)
    cancel_cents: Optional[int] = Field(None, ge=0, le=1_000_000_000_000)


class RoleLimits(BaseModel):
    member: Limits
    manager: Limits


class Zone(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    match: list[str] = Field(min_length=1, max_length=40)
    fee_cents: int = Field(0, ge=0, le=10_000_000)
    free_over_cents: Optional[int] = Field(None, ge=0, le=1_000_000_000)


class RulesIn(BaseModel):
    default_vat: Optional[int] = Field(None, ge=0, le=30)
    deposit_over_cents: Optional[int] = Field(None, ge=0, le=1_000_000_000_000)
    deposit_pct: Optional[int] = Field(None, ge=1, le=100)
    min_margin_pct: Optional[float] = Field(None, ge=0, le=100)
    limits: Optional[RoleLimits] = None
    max_attempts: Optional[int] = Field(None, ge=1, le=10)
    max_stops: Optional[int] = Field(None, ge=1, le=200)
    hold_days: Optional[int] = Field(None, ge=1, le=365)
    pickup_slot_capacity: Optional[int] = Field(None, ge=0, le=200)
    pickup_requires_payment: Optional[bool] = None
    credit_warning_pct: Optional[int] = Field(None, ge=1, le=100)
    cost_alert_pct: Optional[int] = Field(None, ge=0, le=100)
    zones: Optional[list[Zone]] = Field(None, max_length=50)
    messages: Optional[bool] = None
    auto_send: Optional[bool] = None
    loyalty: Optional[bool] = None
    points_per_euro: Optional[float] = Field(None, ge=0.01, le=100)
    point_value_cents: Optional[float] = Field(None, ge=0.01, le=10_000)
    points_minimum: Optional[int] = Field(None, ge=1, le=1_000_000)
    warranty_months: Optional[int] = Field(None, ge=0, le=600)
    case_days: Optional[int] = Field(None, ge=1, le=365)
    daily_orders: Optional[int] = Field(None, ge=1, le=10_000)
    check_ean: Optional[bool] = None
    referral_cents: Optional[int] = Field(None, ge=0, le=100_000)
    referral_min_cents: Optional[int] = Field(None, ge=0, le=10_000_000)


NULLABLE = {"daily_orders", "deposit_over_cents", "min_margin_pct"}


@router.put("/workspace/business-rules")
async def set_rules(body: RulesIn, p: Principal = Depends(require("settings:manage"))):
    sent = {k: v for k, v in body.model_dump(exclude_unset=True).items() if v is not None or k in NULLABLE}
    if "default_vat" in sent and sent["default_vat"] not in VAT_RATES:
        raise HTTPException(422, "Escolha uma taxa de IVA da lista.")
    for zone in sent.get("zones") or []:
        zone["match"] = [m.strip() for m in zone["match"] if m.strip()]
        if not zone["match"]:
            raise HTTPException(422, f"Indique os códigos postais ou localidades da zona {zone['name']}.")
    if sent:
        await db.tenants.update_one({"id": p.tenant_id}, {"$set": {f"business_rules.{k}": v for k, v in sent.items()}})
        await p.repo("security_events").insert({"id": new_id(), "kind": "rules", "text": "Regras comerciais alteradas", "user_name": p.name, "at": now_iso()})
    from routes_workspace import _tenant
    return await _tenant(p)


# Equipa ---------------------------------------------------------------------------------------------------
class Absence(BaseModel):
    start: str = Field(max_length=10)
    end: str = Field(max_length=10)
    substitute_id: Optional[str] = Field(None, max_length=64)


SKILLS = ("comprar", "preparar", "entregar", "atender")


class AvailabilityIn(BaseModel):
    absences: list[Absence] = Field(default_factory=list, max_length=50)
    workdays: list[int] = Field(default_factory=list, max_length=7)
    max_load: Optional[int] = Field(None, ge=1, le=10_000)
    skills: list[Literal["comprar", "preparar", "entregar", "atender"]] = Field(default_factory=list, max_length=4)
    move_open: bool = False


@router.put("/team/members/{user_id}/availability")
@atomic
async def availability(user_id: str, body: AvailabilityIn, p: Principal = Depends(require("team:manage"))):
    members = {m["user_id"]: m for m in await tenant_members(p.tenant_id)}
    if user_id not in members:
        not_found("Pessoa")
    rows = []
    for item in body.absences:
        if not valid_date(item.start) or not valid_date(item.end) or item.start > item.end:
            raise HTTPException(422, "Indique o início e o fim de cada ausência.")
        if item.substitute_id and (item.substitute_id == user_id or item.substitute_id not in members):
            raise HTTPException(422, "Escolha outra pessoa da equipa como substituto.")
        rows.append({"from": item.start, "to": item.end, "substitute_id": item.substitute_id or None})
    rows.sort(key=lambda r: r["from"])
    if any(a["to"] >= b["from"] for a, b in zip(rows, rows[1:])):
        raise HTTPException(422, "Há ausências sobrepostas.")
    if any(not 0 <= d <= 6 for d in body.workdays):
        raise HTTPException(422, "Dias de trabalho inválidos.")
    await db.users.update_one({"user_id": user_id, "tenant_id": p.tenant_id, **in_env()}, {"$set": {
        "absences": rows, "workdays": sorted(set(body.workdays)), "max_load": body.max_load, "skills": sorted(set(body.skills))}}, **session_args())
    moved = 0
    away = absence({"absences": rows}, today(p))
    if body.move_open and away:
        fresh = [{**m, "absences": rows} if m["user_id"] == user_id else m for m in members.values()]
        target = stand_in(fresh, user_id, today(p), eligible=lambda m: m.get("can_receive_orders", True))
        if not target:
            raise HTTPException(409, "O substituto não está disponível. Escolha outra pessoa.")
        moved = await hand_over(p, user_id, members[target], "Substituição durante a ausência")
    return {"ok": True, "moved": moved}


async def hand_over(p, source_id, target, note, ids=None):
    if not target.get("can_receive_orders", True):
        raise HTTPException(422, "Esta pessoa não tem autorização para tratar encomendas.")
    query = {"assignee_id": source_id, "is_closed": False, **({"id": {"$in": ids}} if ids is not None else {})}
    orders = await p.repo("orders").find(query, limit=2000)
    limited = target.get("role") == "member" and target.get("location_ids")
    if limited and any(o.get("location_id") not in target["location_ids"] for o in orders):
        raise HTTPException(409, f"{target['name']} não tem acesso a todos os estabelecimentos destas encomendas.")
    for order in orders:
        result = await p.repo("orders").update_one({"id": order["id"], "updated_at": order["updated_at"]},
                                                   {"$set": {"assignee_id": target["user_id"], "updated_at": now_iso()}})
        if not result.matched_count:
            raise HTTPException(409, "Uma das encomendas foi alterada entretanto. Tente novamente.")
        await add_event(p, order["id"], "updated", f"Responsável: {target['name']} · {note}")
    await p.repo("shipments").update_many({"assignee_id": source_id, "state": {"$in": ["scheduled", "preparing", "ready"]},
                                           **({"order_id": {"$in": ids}} if ids is not None else {})}, {"$set": {"assignee_id": target["user_id"]}})
    await p.repo("order_tasks").update_many({"assignee_id": source_id, "done": {"$ne": True}, **({"order_id": {"$in": ids}} if ids is not None else {})},
                                            {"$set": {"assignee_id": target["user_id"]}})
    if orders:
        await p.repo("notifications").insert_many([{"id": new_id(), "user_id": target["user_id"], "kind": "assigned", "read": False, "created_at": now_iso(),
                                                    "text": f"{p.name} passou-lhe {len(orders)} encomenda(s)", "order_id": orders[0]["id"]}])
    return len(orders)


class HandoverIn(BaseModel):
    to_id: str = Field(max_length=64)


@router.post("/team/members/{user_id}/handover")
@atomic
async def handover(user_id: str, body: HandoverIn, p: Principal = Depends(require("order:assign"))):
    members = {m["user_id"]: m for m in await tenant_members(p.tenant_id)}
    if user_id not in members or body.to_id not in members or user_id == body.to_id:
        raise HTTPException(422, "Escolha duas pessoas diferentes.")
    if absence(members[body.to_id], today(p)):
        raise HTTPException(409, f"{members[body.to_id]['name']} está ausente hoje.")
    return {"ok": True, "moved": await hand_over(p, user_id, members[body.to_id], f"Passagem de {members[user_id]['name']}")}


@router.get("/team/metrics")
async def metrics(days: int = Query(30, ge=7, le=365), p: Principal = Depends(require("team:read"))):
    if p.role == "member":
        members = [m for m in await tenant_members(p.tenant_id) if m["user_id"] == p.user_id]
    else:
        members = await tenant_members(p.tenant_id)
    since, now = today(p, -days), today(p)
    out = []
    for member in members:
        mine = await p.repo("orders").find({"assignee_id": member["user_id"], "$or": [{"is_closed": False}, {"delivered_at": {"$gte": since}}]}, limit=5000)
        done = [o for o in mine if str(o.get("delivered_at") or "")[:10] >= since and not o.get("cancellation")]
        spent = [(date.fromisoformat(o["delivered_at"][:10]) - date.fromisoformat(o["created_at"][:10])).days for o in done]
        late = sum(bool(o.get("due_date")) and o["delivered_at"][:10] > o["due_date"] for o in done)
        live = [o for o in mine if not o["is_closed"]]
        trips = await p.repo("shipments").count({"assignee_id": member["user_id"], "state": "done", "updated_at": {"$gte": since}})
        load = round(sum(workload(o, now) for o in live), 1)
        out.append({"user_id": member["user_id"], "name": member["name"], "open": len(live), "load": load, "max_load": member.get("max_load"),
                    "done": len(done), "late": late, "average_days": round(sum(spent) / len(spent), 1) if spent else None, "deliveries": trips,
                    "absent": bool(absence(member, now)), "skills": member.get("skills") or []})
    return {"days": days, "items": out}


class ShiftIn(BaseModel):
    to_id: str = Field(max_length=64)
    note: str = Field("", max_length=2000)
    order_ids: list[str] = Field(default_factory=list, max_length=200)


@router.get("/handovers")
async def list_handovers(p: Principal = Depends(require("order:read"))):
    rows = await p.repo("handovers").find({"$or": [{"to_id": p.user_id}, {"from_id": p.user_id}]}, sort=[("created_at", -1)], limit=20)
    return {"items": [{k: r.get(k) for k in ("id", "from_id", "from_name", "to_id", "to_name", "note", "orders", "created_at", "confirmed_at")} for r in rows]}


@router.post("/handovers", status_code=201)
async def create_handover(body: ShiftIn, p: Principal = Depends(require("order:update"))):
    target = next((m for m in await tenant_members(p.tenant_id) if m["user_id"] == body.to_id and m["user_id"] != p.user_id), None)
    if not target:
        raise HTTPException(422, "Escolha outra pessoa da equipa.")
    orders = await p.repo("orders").find({"$and": [p.order_scope(), {"id": {"$in": body.order_ids}, "is_closed": False}]}, projection={"id": 1, "number": 1, "title": 1}, limit=200)
    if not orders and not body.note.strip():
        raise HTTPException(422, "Escolha encomendas ou escreva uma nota.")
    row = {"id": new_id(), "from_id": p.user_id, "from_name": p.name, "to_id": target["user_id"], "to_name": target["name"], "note": body.note.strip(),
           "orders": orders, "created_at": now_iso(), "confirmed_at": None}
    await p.repo("handovers").insert(row)
    if orders:
        await notify(p, {target["user_id"]}, "assigned", f"{p.name} deixou-lhe a passagem de turno", orders[0])
    return {"id": row["id"]}


@router.post("/handovers/{handover_id}/confirm")
@atomic
async def confirm_handover(handover_id: str, p: Principal = Depends(require("order:update"))):
    row = await p.repo("handovers").find_one({"id": handover_id, "to_id": p.user_id})
    if not row:
        not_found("Passagem de turno")
    result = await p.repo("handovers").update_one({"id": handover_id, "confirmed_at": None}, {"$set": {"confirmed_at": now_iso()}})
    if not result.matched_count:
        return {"ok": True}
    me = next(m for m in await tenant_members(p.tenant_id) if m["user_id"] == p.user_id)
    moved = await hand_over(p, row["from_id"], me, "Passagem de turno", [o["id"] for o in row["orders"]])
    return {"ok": True, "moved": moved}


# O que precisa de atenção em toda a empresa ------------------------------------------------------------------
@router.get("/operations/alerts")
async def alerts(p: Principal = Depends(require("order:read"))):
    out, now = [], today(p)

    def add(kind, title, count, target, tone="amber", detail=""):
        if count:
            out.append({"kind": kind, "title": title, "count": count, "target": target, "tone": tone, "detail": detail})
    orders, shipments = p.repo("orders"), p.repo("shipments")
    approvals = await orders.find({"$and": [p.order_scope(), {"is_closed": False, "approval.state": "pending"}]}, projection={"id": 1}, limit=200)
    add("approval", "A aguardar aprovação", len(approvals), "encomendas/" + approvals[0]["id"] if len(approvals) == 1 else "encomendas", "red")
    add("failed", "Entregas à espera de decisão", await shipments.count({"state": "failed"}), "entregas/falhadas", "red")
    add("forgotten", "Levantamentos fora do prazo", await shipments.count({"kind": "pickup", "state": "ready", "hold_until": {"$lt": now}}), "entregas/esquecidos")
    add("delivery", "Entregas de hoje", await shipments.count({"kind": "delivery", "state": {"$in": ["scheduled", "preparing", "ready", "out"]}, "date": {"$lte": now, "$ne": None}}), "entregas", "blue")
    if p.can("catalog:write"):
        purchases = p.repo("purchases")
        add("purchase_late", "Compras em atraso", await purchases.count({"state": {"$in": ["sent", "confirmed", "partial"]}, "expected_on": {"$lt": now, "$ne": None}}), "compras/em-curso", "red")
        add("claims", "Reclamações a fornecedores", await purchases.count({"claims": {"$elemMatch": {"state": "open"}}}), "compras/reclamacoes")
        if stock_enabled():
            low = {r["id"]: r["min_stock"] for r in await p.repo("products").find({"min_stock": {"$gt": 0}, "discontinued": {"$ne": True}}, projection={"id": 1, "min_stock": 1}, limit=2000)}
            stocks = await p.repo("inventory").find({"product_id": {"$in": list(low)}}, projection={"movements": 0}, limit=5000)
            add("low_stock", "Artigos abaixo do mínimo", sum((s["on_hand"] - s["reserved"]) / SCALE < low[s["product_id"]] for s in stocks), "stock/low")
    if p.can("payment:manage"):
        customers = {c["id"]: c for c in await p.repo("customers").find({"archived": {"$ne": True}}, limit=5000)}
        groups = {}
        for order in await orders.find({"customer_id": {"$ne": None}, "cancellation": {"$exists": False}}, projection=MONEY, limit=20000):
            groups.setdefault(order["customer_id"], []).append(order)
        overdue = [(cid, receivable(rows, customers[cid].get("payment_terms_days"), now)["overdue_cents"]) for cid, rows in groups.items() if cid in customers]
        overdue = [(cid, value) for cid, value in overdue if value]
        add("overdue", "Clientes com pagamentos vencidos", len(overdue), "contas", "red", euro(sum(v for _, v in overdue)) if overdue else "")
        quiet = [customers[cid]["name"] for cid, rows in groups.items() if cid in customers and lapsed([o["created_at"] for o in rows], now)]
        add("quiet", "Clientes habituais parados", len(quiet), "posvenda/arrefecer", "neutral", ", ".join(quiet[:3]))
    add("cases", "Reclamações fora do prazo", await p.repo("cases").count({"state": {"$ne": "closed"}, "due": {"$lt": now}}), "posvenda", "red")
    add("reviews", "Avaliações baixas por tratar", await orders.count({"$and": [p.order_scope(), {"review.handled": False}]}), "posvenda/avaliacoes", "red")
    add("requests", "Pedidos por responder", await p.repo("requests").count({"state": "new", "reply_by": {"$lte": now}}), "pedidos", "red")
    from routes_requests import waiting_rows
    add("waitlist", "Artigos que já chegaram para quem espera", sum(r["ready"] and r["state"] == "waiting" for r in await waiting_rows(p)), "pedidos/espera", "green")
    add("client", "À espera da resposta do cliente", await orders.count({"$and": [p.order_scope(), {"is_closed": False, "client_pending.0": {"$exists": True}}]}), "seguimento", "amber")
    waiting = await p.repo("messages").count({"state": {"$in": ["pending", "failed"]}})
    add("messages", "Avisos a clientes por enviar", waiting, "entregas/avisos", "blue")
    return {"items": out}


async def daily_reminders(p):
    """Corre no servidor: lembra levantamentos e pagamentos vencidos, uma vez por ocasião."""
    now = today(p)
    soon = (date.fromisoformat(now) + timedelta(days=2)).isoformat()
    for row in await p.repo("shipments").find({"kind": "pickup", "state": "ready", "hold_until": {"$lte": soon}}, limit=300):
        order = await p.repo("orders").find_one({"id": row["order_id"], "is_closed": False})
        if order:
            await queue_message(p, order, "reminder", f"{row['id']}:{row['hold_until']}", code=row["code"], hold_until=row["hold_until"])
    customers = {c["id"]: c for c in await p.repo("customers").find({}, limit=5000)}
    for order in await p.repo("orders").find({"customer_id": {"$ne": None}, "delivered_at": {"$ne": None}, "cancellation": {"$exists": False}}, limit=5000, sort=[("delivered_at", -1)]):
        terms = (customers.get(order["customer_id"]) or {}).get("payment_terms_days")
        account = aging([order], terms, now)
        overdue, late = account["overdue_cents"], account["days_late"]
        stage = dunning_stage(late)
        if overdue and stage:
            await queue_message(p, order, "payment", f"etapa{stage}", amount=overdue,
                                text=f"{STAGES[stage - 1][1]}: está por regularizar o valor de {euro(overdue)} da encomenda {order['number']}, vencido há {late} dias.")
    from automation import run_automations
    for order in await p.repo("orders").find({"is_closed": False, "due_date": {"$ne": None, "$lt": now}, "delivery_completed": {"$ne": True}}, limit=1000):
        await run_automations(p, "late", order, key=order["due_date"])
