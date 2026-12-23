"""Entregas e levantamentos. Cada saída tem registo próprio: quem, quando, o quê e a prova."""
import re
import secrets
from datetime import date, timedelta
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from authz import Principal, forbid, not_found, require, tenant_members
from commercial import cents, payment_summary
from contact_search import order_search_parts
from core import new_id, now_iso, valid_date
from fulfil import (ACTIVE, close_shipments, drop_quantity, find_line, fresh_or_409, lines_of, products_of, r3, save_order,
                    settle_items, shift_line, today)
from messages import queue_message
from policy import absence, approver, euro, line_amount, order_gate, policy, shipping_fee, zone_for
from routes_orders import _names, add_event, contact_name, editable_order, load_order, notify
from automation import run_automations
from uow import atomic

router = APIRouter(prefix="/api")
CLOCK = r"^(?:[01]\d|2[0-3]):[0-5]\d$"
STATE_NAMES = {"scheduled": "Agendada", "preparing": "Em preparação", "ready": "Pronta", "out": "A caminho", "done": "Concluída",
               "failed": "Falhada", "cancelled": "Cancelada"}
FIELDS = ("id", "order_id", "number", "kind", "state", "date", "from", "to", "lines", "assignee_id", "vehicle", "zone", "stop",
          "address", "instructions", "attempts", "code", "hold_until", "collect_cents", "authorized", "order_number", "customer_name",
          "phone", "created_at", "updated_at", "refused", "cancel_reason", "eta")


def shipment_view(row, names=None):
    out = {k: row.get(k) for k in FIELDS}
    proof = row.get("proof")
    out["proof"] = {**{k: v for k, v in proof.items() if k != "photo"}, "has_photo": bool(proof.get("photo"))} if proof else None
    check = row.get("check") or {}
    out["check"] = {k: check[k] for k in ("at", "by", "manual") if k in check} if check.get("ok") and check["lines"] == sorted([[x["line_id"], x["qty"]] for x in row["lines"]]) else None
    out["assignee_name"] = (names or {}).get(row.get("assignee_id"), "")
    out["state_name"] = "Reagendada" if row["state"] == "scheduled" and row.get("attempts") else STATE_NAMES[row["state"]]
    return out


def outstanding(order) -> int:
    return payment_summary(order)["outstanding_cents"]


async def names_of(p):
    return {m["user_id"]: m["name"] for m in await tenant_members(p.tenant_id)}


async def load_shipment(p, shipment_id, *, act=False):
    """Quem faz a entrega pode tratá-la mesmo que a encomenda pertença a outra pessoa."""
    row = await p.repo("shipments").find_one({"id": shipment_id})
    if not row:
        not_found("Entrega")
    mine = row.get("assignee_id") == p.user_id
    if mine:
        order = await p.repo("orders").find_one({"id": row["order_id"]})
        if not order:
            not_found("Encomenda")
    else:
        order = await load_order(p, row["order_id"])
    if act and not mine and not p.can_edit(order):
        forbid("Só pode tratar entregas suas ou de encomendas que lhe estão atribuídas.")
    return row, order


async def save_shipment(p, row, changes, *, push=None):
    changes = {**changes, "updated_at": now_iso()}
    result = await p.repo("shipments").update_one({"id": row["id"], "updated_at": row["updated_at"]},
                                                  {"$set": changes, **({"$push": push} if push else {})})
    if not result.matched_count:
        raise HTTPException(409, "Esta entrega foi alterada entretanto. Atualize a página.")
    fresh = {**row, **changes}
    for key, value in (push or {}).items():
        fresh[key] = [*(row.get(key) or []), value]
    return fresh


async def committed(p, order_id, skip=None, states=ACTIVE) -> dict:
    """Quantidades já destinadas a outras saídas em curso, por artigo."""
    used = {}
    for row in await p.repo("shipments").find({"order_id": order_id, "state": {"$in": list(states)}, "id": {"$ne": skip}}, limit=100):
        for line in row["lines"]:
            used[line["line_id"]] = r3(used.get(line["line_id"], 0) + line["qty"])
    return used


async def check_lines(p, order, lines, *, arrived, skip=None) -> list:
    """Nunca promete a mesma unidade duas vezes; ao sair, só conta o que já chegou."""
    items, used, out = lines_of(order), await committed(p, order["id"], skip), []
    for entry in lines:
        item = find_line(items, entry["line_id"])
        base = item["received_qty"] if arrived else item["qty"]
        room = max(0, r3(base - item["delivered_qty"] - used.get(item["line_id"], 0)))
        if entry["qty"] > room:
            raise HTTPException(409, f"{item['name']}: só há {room:g} " + ("recebidas por entregar." if arrived else "por destinar."))
        out.append({"line_id": item["line_id"], "name": item["name"], "qty": entry["qty"], "service": bool(item.get("service")),
                    **({"position": item["storage_position"]} if item.get("storage_position") else {})})
    return out


async def new_code(p) -> str:
    for _ in range(20):
        code = f"{secrets.randbelow(900000) + 100000}"
        if not await p.repo("shipments").count({"code": code, "state": {"$in": list(ACTIVE)}}):
            return code
    raise HTTPException(503, "Não foi possível gerar o código. Tente novamente.")


async def build(p, order, kind, lines, **data) -> dict:
    count = await p.repo("shipments").count({"order_id": order["id"]})
    customer = await p.repo("customers").find_one({"id": order.get("customer_id")}) if order.get("customer_id") else None
    contact = order.get("customer_contact") or {}
    zone = zone_for(p.tenant, data.get("address")) if kind == "delivery" else None
    now = now_iso()
    return {"id": new_id(), "order_id": order["id"], "number": f"{order['number']}/{count + 1}", "order_number": order["number"],
            "customer_name": (customer or {}).get("name") or contact_name(contact), "phone": contact.get("phone") or (customer or {}).get("phone", ""),
            "kind": kind, "lines": lines, "attempts": [], "zone": zone["name"] if zone else "", "stop": 0,
            "location_id": order.get("location_id"), "created_by": p.user_id, "created_at": now, "updated_at": now,
            "search": order.get("search", ""), **data}


async def warnings_for(p, row) -> list:
    """Avisos que não impedem: horas sobrepostas, demasiadas paragens ou pessoa ausente."""
    if not row.get("assignee_id") or not row.get("date"):
        return []
    notes = []
    others = await p.repo("shipments").find({"assignee_id": row["assignee_id"], "date": row["date"], "state": {"$in": list(ACTIVE)},
                                             "kind": "delivery", "id": {"$ne": row["id"]}}, limit=200)
    clash = [o["number"] for o in others if row.get("from") and o.get("from") and row["from"] < o["to"] and o["from"] < row["to"]]
    if clash:
        notes.append("Horário sobreposto com " + ", ".join(clash[:3]) + ".")
    if len(others) + 1 > policy(p.tenant)["max_stops"]:
        notes.append(f"{len(others) + 1} paragens neste dia, acima do máximo de {policy(p.tenant)['max_stops']}.")
    member = next((m for m in await tenant_members(p.tenant_id) if m["user_id"] == row["assignee_id"]), None)
    if member and absence(member, row["date"]):
        notes.append(f"{member['name']} está ausente neste dia.")
    return notes


class LineQty(BaseModel):
    line_id: str = Field(max_length=64)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)


class SlotIn(BaseModel):
    date: Optional[str] = Field(None, max_length=10)
    start: Optional[str] = Field(None, pattern=CLOCK)
    end: Optional[str] = Field(None, pattern=CLOCK)


class ShipmentIn(SlotIn):
    kind: Literal["delivery", "pickup"]
    lines: Optional[list[LineQty]] = Field(None, min_length=1, max_length=100)
    assignee_id: Optional[str] = Field(None, max_length=64)
    vehicle: str = Field("", max_length=40)
    address: str = Field("", max_length=500)
    instructions: str = Field("", max_length=400)
    authorized: str = Field("", max_length=120)
    collect_cents: int = Field(0, ge=0, le=1_000_000_000)
    expected_updated_at: str


def check_slot(p, body):
    if body.date and (not valid_date(body.date) or body.date < today(p)):
        raise HTTPException(422, "Escolha uma data a partir de hoje.")
    if bool(body.start) != bool(body.end) or (body.start and (not body.date or body.start >= body.end)):
        raise HTTPException(422, "Indique a data e as duas horas, com o fim depois do início.")


async def check_assignee(p, user_id):
    if user_id and not any(m["user_id"] == user_id for m in await tenant_members(p.tenant_id)):
        raise HTTPException(422, "Escolha uma pessoa da equipa.")


async def check_capacity(p, body, location_id, skip=None):
    limit = policy(p.tenant)["pickup_slot_capacity"]
    if not limit or not body.start:
        return
    hour = body.start[:2]
    taken = await p.repo("shipments").count({"kind": "pickup", "date": body.date, "from": {"$gte": hour + ":00", "$lte": hour + ":59"},
                                             "location_id": location_id, "state": {"$in": list(ACTIVE)}, "id": {"$ne": skip}})
    if taken >= limit:
        raise HTTPException(409, f"O período das {hour}h já está completo. Escolha outra hora.")


@router.post("/orders/{order_id}/shipments", status_code=201)
@atomic
async def create_shipment(order_id: str, body: ShipmentIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    if order.get("is_closed") or order.get("delivery_completed"):
        raise HTTPException(409, "Esta encomenda já não tem artigos por entregar.")
    check_slot(p, body)
    await check_assignee(p, body.assignee_id)
    if body.kind == "pickup":
        await check_capacity(p, body, order.get("location_id"))
    if body.lines is None:
        used = await committed(p, order_id)
        wanted = [{"line_id": i["line_id"], "qty": r3(i["qty"] - i["delivered_qty"] - used.get(i["line_id"], 0))} for i in lines_of(order) if not i.get("shipping")]
        wanted = [w for w in wanted if w["qty"] > 0]
    else:
        wanted = [line.model_dump() for line in body.lines]
        if len({w["line_id"] for w in wanted}) != len(wanted):
            raise HTTPException(422, "Há artigos repetidos.")
    if not wanted:
        raise HTTPException(409, "Todos os artigos já têm uma saída marcada.")
    lines = await check_lines(p, order, wanted, arrived=False)
    address = body.address.strip() or order.get("delivery_address", "")
    if body.kind == "delivery" and not address:
        raise HTTPException(422, "Indique a morada da entrega.")
    if body.collect_cents > outstanding(order):
        raise HTTPException(422, "O valor a cobrar é superior ao que falta pagar.")
    extra = {"code": await new_code(p)} if body.kind == "pickup" else {"address": address, "vehicle": body.vehicle.strip()}
    row = await build(p, order, body.kind, lines, state="scheduled", date=body.date, assignee_id=body.assignee_id or None,
                      instructions=body.instructions.strip(), authorized=body.authorized.strip(), collect_cents=body.collect_cents,
                      **{"from": body.start, "to": body.end}, **extra)
    await p.repo("shipments").insert(row)
    order = await save_order(p, order, {})
    noun = "Entrega" if body.kind == "delivery" else "Levantamento"
    await add_event(p, order_id, "shipment", f"{noun} {row['number']} " + (f"para {'/'.join(reversed(body.date.split('-')))}" if body.date else "por agendar"))
    await notify(p, {row["assignee_id"]}, "assigned", f"{noun} {row['number']} atribuído a si", order)
    if body.date and body.kind == "delivery":
        await queue_message(p, order, "scheduled", row["id"] + body.date, date=body.date, **{"from": body.start, "to": body.end})
    return {**shipment_view(row, await names_of(p)), "warnings": await warnings_for(p, row)}


async def after_reception(p, order):
    """Tudo recebido: o levantamento fica pronto com código; a entrega passa a poder ser marcada."""
    goods = [i for i in order["items"] if not i.get("service")]
    if order.get("is_closed") or order.get("delivery_completed") or not goods or any(i["received_qty"] < i["qty"] for i in goods):
        return
    if order.get("delivery_required") is False:
        ready = await p.repo("shipments").find({"order_id": order["id"], "kind": "pickup", "state": {"$in": ["scheduled", "preparing"]}}, limit=20)
        if not order_gate(order, p.tenant):
            used = await committed(p, order["id"])
            left = [{"line_id": i["line_id"], "name": i["name"], "qty": r3(i["qty"] - i["delivered_qty"] - used.get(i["line_id"], 0)),
                     "service": bool(i.get("service"))} for i in order["items"] if not i.get("shipping")]
            left = [i for i in left if i["qty"] > 0]
            if left:
                row = await build(p, order, "pickup", left, state="scheduled", code=await new_code(p), date=None)
                await p.repo("shipments").insert(row)
                ready.append(row)
            for row in ready:
                await make_ready(p, order, row)
    await notify(p, {order.get("assignee_id")}, "status", f"{order['number']} tem todos os artigos: " +
                 ("pronta a levantar" if order.get("delivery_required") is False else "pode marcar a entrega"), order)


async def make_ready(p, order, row):
    changes = {"state": "ready"}
    if row["kind"] == "pickup":
        changes["hold_until"] = row.get("hold_until") or today(p, policy(p.tenant)["hold_days"])
    row = await save_shipment(p, row, changes)
    if row["kind"] == "pickup":
        await queue_message(p, order, "ready", row["id"], code=row["code"], hold_until=row["hold_until"])
        await run_automations(p, "ready", order, key=row["id"])
    return row


class PatchShipment(SlotIn):
    assignee_id: Optional[str] = Field(None, max_length=64)
    vehicle: Optional[str] = Field(None, max_length=40)
    instructions: Optional[str] = Field(None, max_length=400)
    authorized: Optional[str] = Field(None, max_length=120)
    collect_cents: Optional[int] = Field(None, ge=0, le=1_000_000_000)
    expected_updated_at: str


@router.patch("/shipments/{shipment_id}")
@atomic
async def update_shipment(shipment_id: str, body: PatchShipment, p: Principal = Depends(require("order:update"))):
    row, order = await load_shipment(p, shipment_id, act=True)
    if row["state"] not in ACTIVE or body.expected_updated_at != row["updated_at"]:
        raise HTTPException(409, "Esta entrega foi alterada entretanto. Atualize a página.")
    sent, changes = body.model_fields_set, {}
    if sent & {"date", "start", "end"}:
        check_slot(p, body)
        if row["kind"] == "pickup":
            await check_capacity(p, body, row.get("location_id"), row["id"])
        changes.update({"date": body.date, "from": body.start, "to": body.end})
    if "assignee_id" in sent:
        await check_assignee(p, body.assignee_id)
        changes["assignee_id"] = body.assignee_id or None
    if "collect_cents" in sent:
        if (body.collect_cents or 0) > outstanding(order):
            raise HTTPException(422, "O valor a cobrar é superior ao que falta pagar.")
        changes["collect_cents"] = body.collect_cents or 0
    for key in ("vehicle", "instructions", "authorized"):
        if key in sent:
            changes[key] = (getattr(body, key) or "").strip()
    moved = "date" in changes and changes["date"] and changes["date"] != row.get("date")
    row = await save_shipment(p, row, changes)
    if moved:
        await add_event(p, order["id"], "shipment", f"{row['number']}: nova data {'/'.join(reversed(row['date'].split('-')))}")
        if row["kind"] == "delivery":
            await queue_message(p, order, "scheduled", row["id"] + row["date"], date=row["date"], **{"from": row["from"], "to": row["to"]})
    if changes.get("assignee_id"):
        await notify(p, {row["assignee_id"]}, "assigned", f"{row['number']} atribuída a si", order)
    return {**shipment_view(row, await names_of(p)), "warnings": await warnings_for(p, row)}


def require_check(p, row, order, state):
    if state != "preparing" and policy(p.tenant)["check_ean"]:
        from routes_approvals import check_missing
        problem = check_missing(row, order)
        if problem:
            raise HTTPException(409, problem)


class StateIn(BaseModel):
    state: Literal["scheduled", "preparing", "ready", "out", "cancelled"]
    reason: str = Field("", max_length=300)
    expected_updated_at: str


NEXT = {"scheduled": {"preparing", "ready", "out", "cancelled"}, "preparing": {"scheduled", "ready", "out", "cancelled"},
        "ready": {"preparing", "out", "cancelled"}, "out": {"ready", "cancelled"}, "failed": {"scheduled", "cancelled"}}


@router.post("/shipments/{shipment_id}/state")
@atomic
async def change_state(shipment_id: str, body: StateIn, p: Principal = Depends(require("order:update"))):
    row, order = await load_shipment(p, shipment_id, act=True)
    if body.expected_updated_at != row["updated_at"]:
        raise HTTPException(409, "Esta entrega foi alterada entretanto. Atualize a página.")
    if body.state not in NEXT.get(row["state"], ()) or (row["kind"] == "pickup" and body.state == "out"):
        raise HTTPException(409, "Este passo não é possível a partir do estado atual.")
    if row["state"] == "failed" and not approver(p):
        forbid("Depois do máximo de tentativas, a decisão é de um gestor.")
    if body.state == "cancelled" and not body.reason.strip():
        raise HTTPException(422, "Indique o motivo.")
    if body.state in ("preparing", "ready", "out"):
        problem = order_gate(order, p.tenant)
        if problem:
            raise HTTPException(409, problem)
        await check_lines(p, order, row["lines"], arrived=True, skip=row["id"])
        require_check(p, row, order, body.state)
    if body.state == "ready":
        row = await make_ready(p, order, row)
    else:
        row = await save_shipment(p, row, {"state": body.state, **({"cancel_reason": body.reason.strip()} if body.state == "cancelled" else {})})
    if body.state == "out":
        await queue_message(p, order, "out", row["id"] + str(len(row["attempts"])), **{"from": row.get("from"), "to": row.get("to")})
    await add_event(p, order["id"], "shipment", f"{row['number']}: {STATE_NAMES[body.state].lower()}" + (f" · {body.reason.strip()}" if body.reason.strip() else ""))
    return shipment_view(row, await names_of(p))


class RefusedIn(LineQty):
    action: Literal["keep", "stock", "supplier", "loss"] = "keep"


class DoneIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    relation: str = Field("", max_length=80)
    signature: str = Field("", max_length=12000, pattern=r"^[\d ,;]*$")
    photo: str = Field("", max_length=130_000)
    refused: list[RefusedIn] = Field(default_factory=list, max_length=100)
    paid_cents: int = Field(0, ge=0, le=1_000_000_000)
    method: Literal["cash", "card", "transfer", "mbway", "multibanco", "other"] = "cash"
    code: str = Field("", max_length=12)
    confirm_unpaid: bool = False
    request_id: str = Field(min_length=16, max_length=64)
    expected_updated_at: str


@router.post("/shipments/{shipment_id}/done")
@atomic
async def finish(shipment_id: str, body: DoneIn, p: Principal = Depends(require("order:update"))):
    row, order = await load_shipment(p, shipment_id, act=True)
    if row["state"] == "done" and row.get("request_id") == body.request_id:
        return {"ok": True, "completed": order.get("delivery_completed", False)}
    if body.expected_updated_at != row["updated_at"] or row["state"] not in ACTIVE:
        raise HTTPException(409, "Esta entrega foi alterada entretanto. Atualize a página.")
    problem = order_gate(order, p.tenant)
    if problem:
        raise HTTPException(409, problem)
    require_check(p, row, order, "done")
    if row["kind"] == "pickup" and body.code and body.code.strip() != row["code"]:
        raise HTTPException(422, "O código não corresponde a este levantamento.")
    if not body.name.strip():
        raise HTTPException(422, "Indique quem recebeu.")
    if body.photo and not re.fullmatch(r"data:image/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+", body.photo):
        raise HTTPException(422, "A fotografia não é válida.")
    owed = outstanding(order)
    if body.paid_cents > owed:
        raise HTTPException(422, f"Só faltam {euro(owed)}.")
    if row["kind"] == "pickup" and owed > body.paid_cents:
        if policy(p.tenant)["pickup_requires_payment"] and not approver(p):
            raise HTTPException(409, f"Faltam {euro(owed - body.paid_cents)}. A empresa exige o pagamento antes do levantamento.")
        if not body.confirm_unpaid:
            raise HTTPException(409, f"Faltam {euro(owed - body.paid_cents)}. Registe o pagamento ou confirme que entrega por pagar.")
    items = lines_of(order)
    await check_lines(p, order, row["lines"], arrived=True, skip=row["id"])
    refused = {r.line_id: r for r in body.refused}
    if not set(refused) <= {line["line_id"] for line in row["lines"]}:
        raise HTTPException(422, "Só pode recusar artigos desta entrega.")
    catalog, changes, push, log = await products_of(p, items), {}, {}, []
    for line in row["lines"]:
        item, no = find_line(items, line["line_id"]), refused.get(line["line_id"])
        back = no.qty if no else 0
        if back > line["qty"]:
            raise HTTPException(422, f"{line['name']}: a quantidade recusada é superior à enviada.")
        product = catalog.get(item.get("product_id"))
        await shift_line(p, order, item, item["received_qty"], r3(item["delivered_qty"] + line["qty"] - back), product=product)
        if back and no.action != "keep":
            await drop_quantity(p, order, item, r3(back), no.action, product)
            log.append({"line_id": item["line_id"], "name": item["name"], "qty": back, "unit_price": item["unit_price"],
                        "reason": "Recusado na entrega", "destination": no.action, "at": now_iso(), "by": p.name})
    items = [i for i in items if i["qty"] > 0]
    changes.update(settle_items(order, items))
    if log:
        changes["cancelled_lines"] = [*(order.get("cancelled_lines") or []), *log]
    paid = body.paid_cents
    after = {**order, **changes}
    if paid:
        paid = min(paid, outstanding(after))
        push["payment_movements"] = {"id": body.request_id, "kind": "payment", "purpose": "standard", "amount_cents": paid,
                                     "method": body.method, "reference": f"Cobrado em {row['number']}", "at": now_iso(), "by": p.name}
        changes["paid_cents"] = order.get("paid_cents", 0) + paid
    if order.get("paid_cents", 0) + paid > cents(changes["total"]) - (order.get("returned_cents") or 0):
        raise HTTPException(409, "O cliente já pagou os artigos recusados. Escolha «fica por entregar» e registe depois a devolução do valor.")
    proof = {"name": body.name.strip(), "relation": body.relation.strip(), "signature": body.signature, "photo": body.photo or None,
             "at": now_iso(), "by": p.name}
    row = await save_shipment(p, row, {"state": "done", "proof": proof, "request_id": body.request_id, "paid_cents": paid,
                                       "refused": [r.model_dump() for r in body.refused]})
    order = await save_order(p, order, changes, push=push, scope=False)
    text = f"{row['number']}: {'entregue a' if row['kind'] == 'delivery' else 'levantado por'} {proof['name']}"
    if paid:
        text += f" · {euro(paid)} cobrados"
    if body.refused:
        text += f" · {len(body.refused)} artigo(s) recusado(s)"
    await add_event(p, order["id"], "shipment", text, origin="shipment_done")
    if order["delivery_completed"]:
        await queue_message(p, order, "delivered", row["id"])
        await run_automations(p, "delivered", order, key=row["id"])
        owed = outstanding(order)
        await notify(p, {order.get("assignee_id")}, "status", f"{order['number']} entregue. " +
                     (f"Falta receber {euro(owed)}." if owed else "Pode ser concluída."), order)
    return {"ok": True, "completed": order["delivery_completed"], "outstanding_cents": outstanding(order)}


class FailIn(SlotIn):
    reason: str = Field(min_length=1, max_length=300)
    expected_updated_at: str


@router.post("/shipments/{shipment_id}/fail")
@atomic
async def fail(shipment_id: str, body: FailIn, p: Principal = Depends(require("order:update"))):
    row, order = await load_shipment(p, shipment_id, act=True)
    if row["kind"] != "delivery" or row["state"] not in ACTIVE or body.expected_updated_at != row["updated_at"]:
        raise HTTPException(409, "Esta entrega foi alterada entretanto. Atualize a página.")
    if not body.reason.strip():
        raise HTTPException(422, "Indique o motivo.")
    check_slot(p, body)
    attempt = {"at": now_iso(), "by": p.name, "reason": body.reason.strip(), "date": row.get("date")}
    tries, limit = len(row["attempts"]) + 1, policy(p.tenant)["max_attempts"]
    last = tries >= limit
    row = await save_shipment(p, row, {"state": "failed" if last else "scheduled", "date": None if last else body.date,
                                       "from": None if last else body.start, "to": None if last else body.end}, push={"attempts": attempt})
    await add_event(p, order["id"], "shipment", f"{row['number']}: tentativa {tries} falhada · {attempt['reason']}" +
                    (f" · nova data {'/'.join(reversed(body.date.split('-')))}" if body.date and not last else ""))
    await queue_message(p, order, "failed", row["id"] + str(tries), date=row["date"], **{"from": row["from"], "to": row["to"]})
    if last:
        chiefs = {m["user_id"] for m in await tenant_members(p.tenant_id) if m["role"] in ("admin", "manager")}
        await notify(p, chiefs, "status", f"{row['number']} falhou {tries} vezes. É preciso decidir o que fazer.", order)
    return {**shipment_view(row, await names_of(p)), "needs_decision": last}


class ExtendIn(BaseModel):
    days: int = Field(ge=1, le=90)
    expected_updated_at: str


@router.post("/shipments/{shipment_id}/extend")
@atomic
async def extend(shipment_id: str, body: ExtendIn, p: Principal = Depends(require("order:update"))):
    row, order = await load_shipment(p, shipment_id, act=True)
    if row["kind"] != "pickup" or row["state"] not in ACTIVE or body.expected_updated_at != row["updated_at"]:
        raise HTTPException(409, "Este levantamento foi alterado entretanto. Atualize a página.")
    base = max(row.get("hold_until") or today(p), today(p))
    until = (date.fromisoformat(base) + timedelta(days=body.days)).isoformat()
    row = await save_shipment(p, row, {"hold_until": until})
    await add_event(p, order["id"], "shipment", f"{row['number']}: guardado até {'/'.join(reversed(until.split('-')))}")
    return shipment_view(row, await names_of(p))


class ModalityIn(BaseModel):
    delivery: bool
    address: str = Field("", max_length=500)
    expected_updated_at: str


@router.post("/orders/{order_id}/modality")
@atomic
async def modality(order_id: str, body: ModalityIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    if order.get("is_closed") or order.get("delivery_completed"):
        raise HTTPException(409, "Esta encomenda já foi entregue ou fechada.")
    address = body.address.strip() or order.get("delivery_address", "")
    if body.delivery and not address:
        raise HTTPException(422, "Indique a morada da entrega.")
    if await p.repo("shipments").count({"order_id": order_id, "state": "out"}):
        raise HTTPException(409, "Há uma entrega a caminho. Conclua-a primeiro.")
    await close_shipments(p, order_id, "Mudou para " + ("entrega" if body.delivery else "levantamento"))
    order = await save_order(p, order, {"delivery_required": body.delivery, "delivery_address": address if body.delivery else ""})
    await add_event(p, order_id, "updated", "Modalidade: " + ("entrega ao cliente" if body.delivery else "levantamento"))
    await after_reception(p, {**order, "items": lines_of(order)})
    return {"ok": True}


class FeeIn(BaseModel):
    amount_cents: Optional[int] = Field(None, ge=0, le=10_000_000)
    expected_updated_at: str


@router.post("/orders/{order_id}/shipping-fee")
@atomic
async def add_fee(order_id: str, body: FeeIn, p: Principal = Depends(require("order:update"))):
    """Os portes são uma linha da encomenda: o total continua a ser a soma do que lá está."""
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    if order.get("is_closed") or not order.get("delivery_required"):
        raise HTTPException(409, "Só pode juntar portes a uma encomenda aberta com entrega.")
    items = [i for i in lines_of(order) if not i.get("shipping")]
    if len(items) >= 100:
        raise HTTPException(409, "A encomenda já tem o máximo de linhas.")
    amount = body.amount_cents
    if amount is None:
        goods = sum(cents(line_amount(i)) for i in items)
        amount = shipping_fee(zone_for(p.tenant, order.get("delivery_address")), goods)
    if amount:
        items.append({"line_id": new_id(), "name": "Portes de entrega", "sku": "", "ean13": "", "product_id": None, "supplier_id": None,
                      "qty": 1, "unit_price": amount / 100, "received_qty": 1, "delivered_qty": 0, "reserved_qty": 0, "returned_qty": 0,
                      "service": True, "shipping": True, "vat_rate": policy(p.tenant)["default_vat"], "supplier_name": ""})
    state = settle_items(order, items)
    if order.get("paid_cents", 0) > cents(state["total"]) - (order.get("returned_cents") or 0):
        raise HTTPException(409, "O cliente já pagou mais do que o novo total.")
    await save_order(p, order, state)
    await add_event(p, order_id, "updated", f"Portes: {euro(amount)}")
    return {"ok": True, "amount_cents": amount}


# Consultas ---------------------------------------------------------------------------------------
async def visible(p, rows):
    """As restrições das encomendas valem para as suas entregas; cada um vê sempre as que lhe foram dadas."""
    if not p.order_scope():
        return rows
    ids = [r["order_id"] for r in rows if r.get("assignee_id") != p.user_id]
    seen = {o["id"] for o in await p.repo("orders").find({"$and": [p.order_scope(), {"id": {"$in": ids}}]}, projection={"id": 1}, limit=2000)}
    return [r for r in rows if r.get("assignee_id") == p.user_id or r["order_id"] in seen]


@router.get("/shipments")
async def list_shipments(view: Literal["day", "ready", "forgotten", "failed", "undated", "history"] = "day", day: str = Query("", max_length=10),
                         mine: bool = False, p: Principal = Depends(require("order:read"))):
    now = today(p)
    chosen = day if valid_date(day) else now
    query = {"day": {"state": {"$in": [*ACTIVE, "done"]}, "date": chosen},
             "ready": {"kind": "pickup", "state": "ready"},
             "forgotten": {"kind": "pickup", "state": "ready", "hold_until": {"$lt": now}},
             "failed": {"state": "failed"}, "undated": {"kind": "delivery", "state": {"$in": list(ACTIVE)}, "date": None},
             "history": {"state": {"$in": ["done", "cancelled"]}}}[view]
    if view == "day" and chosen == now:  # o que ficou para trás continua à vista
        query = {"$or": [query, {"kind": "delivery", "state": {"$in": list(ACTIVE)}, "date": {"$lt": now, "$ne": None}}]}
    if mine:
        query = {"$and": [query, {"assignee_id": p.user_id}]}
    sort = [("updated_at", -1)] if view == "history" else [("stop", 1), ("from", 1), ("created_at", 1)]
    rows = await visible(p, await p.repo("shipments").find(query, sort=sort, limit=300, projection={"proof.photo": 0}))
    names = await names_of(p)
    waiting = []
    if view in ("day", "undated") and not mine:
        orders = await p.repo("orders").find({"$and": [p.order_scope(), {"is_closed": False, "delivery_required": True,
                                              "delivery_completed": {"$ne": True}}]}, sort=[("due_sort", 1)], limit=300)
        busy = {s["order_id"] for s in await p.repo("shipments").find({"state": {"$in": [*ACTIVE, "failed"]}}, projection={"order_id": 1}, limit=2000)}
        for order in orders:
            goods = [i for i in lines_of(order) if not i.get("service")]
            if order["id"] not in busy and all(i["received_qty"] >= i["qty"] for i in goods):
                waiting.append({"id": order["id"], "number": order["number"], "customer_id": order.get("customer_id"), "customer_contact": order.get("customer_contact"), "due_date": order.get("due_date"),
                                "address": order.get("delivery_address", ""), "zone": (zone_for(p.tenant, order.get("delivery_address")) or {}).get("name", "")})
    named = await _names(p, "customers", (row["customer_id"] for row in waiting))
    for row in waiting:
        row["customer_name"] = named.get(row.pop("customer_id"), "") or contact_name(row.pop("customer_contact"))
    base = {"state": {"$in": list(ACTIVE)}}
    counts = {"ready": await p.repo("shipments").count({"kind": "pickup", "state": "ready"}),
              "forgotten": await p.repo("shipments").count({"kind": "pickup", "state": "ready", "hold_until": {"$lt": now}}),
              "failed": await p.repo("shipments").count({"state": "failed"}),
              "undated": await p.repo("shipments").count({**base, "kind": "delivery", "date": None}) + len(waiting)}
    # Quem fecha a saída a partir desta lista também regista o que falta cobrar.
    owed = {o["id"]: outstanding(o) for o in await p.repo("orders").find({"id": {"$in": list({r["order_id"] for r in rows})}}, limit=300)}
    return {"day": chosen, "items": [{**shipment_view(r, names), "outstanding_cents": owed.get(r["order_id"], 0)} for r in rows], "waiting": waiting, "counts": counts}


@router.get("/counter")
async def counter(q: str = Query(min_length=2, max_length=60), p: Principal = Depends(require("order:read"))):
    """Balcão: código, nome, telemóvel ou número da encomenda."""
    text = q.strip()
    digits = re.sub(r"\D", "", text)
    rows = await p.repo("shipments").find({"kind": "pickup", "code": digits, "state": {"$in": list(ACTIVE)}}, limit=5) if len(digits) == 6 else []
    if not rows:
        options = [{"$and": order_search_parts(text)}] if order_search_parts(text) else []
        options.append({"customer_name": {"$regex": re.escape(text), "$options": "i"}})
        if len(digits) >= 6:
            options.append({"phone": {"$regex": r"\D*".join(digits[-9:])}})
        rows = await p.repo("shipments").find({"$and": [{"kind": "pickup", "state": {"$in": list(ACTIVE)}}, {"$or": options}]}, limit=20)
    rows, names = await visible(p, rows), await names_of(p)
    orders = {o["id"]: o for o in await p.repo("orders").find({"id": {"$in": [r["order_id"] for r in rows]}}, limit=20)}
    return {"items": [{**shipment_view(r, names), "title": orders[r["order_id"]]["title"], "outstanding_cents": outstanding(orders[r["order_id"]]),
                       "problem": order_gate(orders[r["order_id"]], p.tenant)} for r in rows if r["order_id"] in orders]}


class OrderStops(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=100)


@router.post("/shipments/reorder")
@atomic
async def reorder(body: OrderStops, p: Principal = Depends(require("order:update"))):
    for index, shipment_id in enumerate(body.ids, 1):
        row, _ = await load_shipment(p, shipment_id, act=True)
        if row.get("stop") != index:
            await p.repo("shipments").update_one({"id": row["id"]}, {"$set": {"stop": index}})
    return {"ok": True}


@router.get("/shipments/{shipment_id}/photo")
async def photo(shipment_id: str, p: Principal = Depends(require("order:read"))):
    import base64
    row, _ = await load_shipment(p, shipment_id)
    data = (row.get("proof") or {}).get("photo")
    if not data:
        not_found("Fotografia")
    head, body = data.split(",", 1)
    return Response(base64.b64decode(body), media_type=head[5:].split(";")[0])


@router.get("/shipments/{shipment_id}/qr")
async def qr(shipment_id: str, p: Principal = Depends(require("order:read"))):
    row, _ = await load_shipment(p, shipment_id)
    if not row.get("code"):
        not_found("Código")
    from reportlab.graphics.barcode.qrencoder import QRCode, QRErrorCorrectLevel
    code = QRCode(None, QRErrorCorrectLevel.M)
    code.addData(row["code"])
    code.make()
    size = code.getModuleCount()
    cells = "".join(f"M{x + 2} {y + 2}h1v1h-1z" for y in range(size) for x in range(size) if code.isDark(y, x))
    return Response(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size + 4} {size + 4}" shape-rendering="crispEdges">'
                    f'<path fill="#fff" d="M0 0h{size + 4}v{size + 4}H0z"/><path d="{cells}"/></svg>', media_type="image/svg+xml")
