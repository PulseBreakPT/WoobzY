"""Resposta do Cais Carga: o que saiu, o que foi entregue e o que falhou fica na encomenda.

Usa as mesmas operações das Entregas, com as mesmas regras. O que não puder ser feito sozinho fica
escrito no histórico, para uma pessoa acabar: nunca se adivinha uma quantidade."""
import hashlib
from datetime import datetime
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

from advanced import token_hash
from authz import Principal, env_name, not_found
from cargo_runs import RunsIn, save_runs
from core import db, now_iso
from fulfil import lines_of, r3
from integration import module_enabled
from routes_orders import add_event, notify
from routes_shipments import (ACTIVE, DoneIn, FailIn, LineQty, RefusedIn, ShipmentIn, StateIn, change_state, committed, create_shipment,
                              fail, finish)
from uow import atomic

router = APIRouter(prefix="/api")
RACE = ("entretanto", "ao mesmo tempo")


async def cargo_key(authorization: str | None = Header(None)) -> Principal:
    raw = (authorization or "").removeprefix("Bearer ")
    if not 32 <= len(raw) <= 100:
        not_found("Acesso")
    key = await db.integration_keys.find_one({"token_hash": token_hash(raw), "env": env_name(), "cargo": True, "expires_at": {"$gt": now_iso()},
                                              "is_deleted": {"$ne": True}}, {"_id": 0})
    tenant = await db.tenants.find_one({"id": key["tenant_id"]}, {"_id": 0}) if key else None
    if not tenant or not module_enabled(tenant):
        not_found("Acesso")
    tenant = {**tenant, "cargo_expires_at": key["expires_at"]}
    return Principal(user_id="cais-carga", email="", name="Cais Carga", role="manager", team_id=None, notify={}, tenant=tenant)


class CarriedIn(BaseModel):
    code: str = Field("", max_length=60)
    name: str = Field("", max_length=200)
    qty: float = Field(ge=0, le=1_000_000, allow_inf_nan=False)


class CargoIn(BaseModel):
    id: str = Field(min_length=1, max_length=170, pattern=r"^[\w.-]+$")
    order: str = Field(min_length=1, max_length=60)
    type: Literal["out", "delivered", "failed"]
    at: str = Field("", max_length=40)
    vehicle: str = Field("", max_length=160)
    driver: str = Field("", max_length=120)
    receiver: str = Field("", max_length=120)
    note: str = Field("", max_length=1000)
    signature: str = Field("", max_length=12000, pattern=r"^[\d ,;]*$")
    items: list[CarriedIn] = Field(default_factory=list, max_length=200)
    damaged: str = Field("", max_length=1000)
    photo: str = Field("", max_length=130_000)


class Review(Exception):
    """Uma pessoa tem de acabar isto na ficha da encomenda."""


def mark(body):
    """O número do aviso junta a carga, a paragem e o tipo: é comprido demais para as Entregas."""
    return "cargo-" + hashlib.sha256(body.id.encode()).hexdigest()[:40]


def clock(p, at):
    try:
        return datetime.fromisoformat(at.replace("Z", "+00:00")).astimezone(ZoneInfo(p.tenant.get("timezone", "Europe/Lisbon"))).strftime("%d/%m às %H:%M")
    except (ValueError, OverflowError):
        return ""


def match(carried, targets) -> dict:
    """Reparte o que foi levado pelas linhas: primeiro pelo código, depois pelo nome."""
    share = {}
    for item in carried:
        left, name = item.qty, item.name.strip().casefold()
        if not left:
            continue
        rows = [t for t in targets if item.code and item.code == t["code"]] or [t for t in targets if name and name == t["name"].strip()[:80].strip().casefold()]
        if not rows:
            raise Review(f"«{item.name or item.code}» não está por entregar nesta encomenda.")
        for row in rows:
            take = min(left, r3(row["qty"] - share.get(row["line_id"], 0)))
            if take > 0:
                share[row["line_id"]] = r3(share.get(row["line_id"], 0) + take)
                left = r3(left - take)
        # O Cais Carga só leva volumes inteiros: 2,5 m seguem como 3.
        if left >= 1:
            raise Review(f"«{item.name or item.code}»: foram levados mais {left:g} do que falta entregar.")
    if not share:
        raise Review("Nenhum artigo foi levado.")
    return share


async def shipments_of(p, order_id):
    rows = await p.repo("shipments").find({"order_id": order_id, "kind": "delivery"}, limit=100)
    return sorted(rows, key=lambda r: (r["state"] == "out", r.get("created_at", "")), reverse=True)


async def ensure_shipment(p, order, body):
    """A entrega que está em curso, ou uma nova só com o que o veículo levou."""
    current = next((r for r in await shipments_of(p, order["id"]) if r["state"] in ACTIVE), None)
    if current:
        return current
    used = await committed(p, order["id"])
    targets = [{"line_id": i["line_id"], "code": i.get("ean13") or "", "name": i["name"], "qty": r3(i["qty"] - i["delivered_qty"] - used.get(i["line_id"], 0))}
               for i in lines_of(order) if not i.get("shipping")]
    share = match(body.items, [t for t in targets if t["qty"] > 0])
    made = await create_shipment(order["id"], ShipmentIn(kind="delivery", vehicle=body.vehicle.strip()[:40], expected_updated_at=order["updated_at"],
                                                         lines=[LineQty(line_id=k, qty=v) for k, v in share.items()]), p)
    return await p.repo("shipments").find_one({"id": made["id"]})


async def left_behind(order, row, body):
    """O que estava na entrega e não ficou no cliente continua por entregar."""
    codes = {i["line_id"]: i.get("ean13") or "" for i in lines_of(order)}
    share = match(body.items, [{**line, "code": codes.get(line["line_id"], "")} for line in row["lines"]])
    back = [(line, r3(line["qty"] - share.get(line["line_id"], 0))) for line in row["lines"]]
    return [(line, qty) for line, qty in back if qty > 0]


async def record(p, body, result, reason=""):
    await p.repo("webhook_deliveries").insert({"id": mark(body), "kind": "cargo", "result": result, "reason": reason, "at": now_iso()})
    return {"result": result, **({"reason": reason} if reason else {})}


@atomic
async def apply(p, body):
    seen = await p.repo("webhook_deliveries").find_one({"id": mark(body)})
    if seen:
        return {"result": "same"}
    order = await p.repo("orders").find_one({"number": body.order.strip()})
    if not order:
        return await record(p, body, "review", f"A encomenda {body.order.strip()} não existe no WoobzY.")
    if order.get("cancellation"):
        raise Review("A encomenda foi cancelada.")
    if order.get("is_closed") or order.get("delivery_completed"):
        if body.type == "delivered" and order.get("delivery_completed"):
            return await record(p, body, "same")
        raise Review("A encomenda já estava fechada.")
    who = ", ".join(x for x in (body.driver.strip(), body.vehicle.strip()) if x)
    if body.type == "failed":
        row = next((r for r in await shipments_of(p, order["id"]) if r["state"] in ACTIVE), None)
        if not row:
            raise Review("Não havia entrega em curso.")
        await fail(row["id"], FailIn(reason=(body.note.strip() or "Não foi possível entregar")[:300], expected_updated_at=row["updated_at"]), p)
    else:
        row = await ensure_shipment(p, order, body)
        if body.type == "out" and row["state"] == "out":
            return await record(p, body, "same")
        order = await p.repo("orders").find_one({"id": order["id"]})
        back = await left_behind(order, row, body)
        if body.type == "out":
            await change_state(row["id"], StateIn(state="out", expected_updated_at=row["updated_at"]), p)
        else:
            await finish(row["id"], DoneIn(name=body.receiver.strip() or "Sem nome", signature=body.signature, photo=body.photo, confirm_unpaid=True,
                                           refused=[RefusedIn(line_id=line["line_id"], qty=qty) for line, qty in back],
                                           request_id=mark(body), expected_updated_at=row["updated_at"]), p)
        if back:
            verb = "não seguiu no veículo" if body.type == "out" else "fica por entregar"
            await add_event(p, order["id"], "shipment", f"{row['number']}: {verb}: " + ", ".join(f"{qty:g} × {line['name']}" for line, qty in back)[:600])
    said = {"out": "saiu", "delivered": "entregue", "failed": "tentativa"}[body.type]
    text = " · ".join(x for x in (f"Cais Carga: {said} {clock(p, body.at)}".strip(), who, body.note.strip() if body.type == "delivered" else "",
                                  f"danificado: {body.damaged.strip()}" if body.damaged.strip() else "") if x)
    await add_event(p, order["id"], "shipment", text[:1000])
    if body.damaged.strip():
        await notify(p, {order.get("assignee_id")}, "status", f"{order['number']} foi entregue com artigos danificados.", order)
    return await record(p, body, "done")


@atomic
async def ask_person(p, body, reason):
    """A operação ficou desfeita. Aqui só se escreve o que aconteceu e o que falta."""
    order = await p.repo("orders").find_one({"number": body.order.strip()})
    what = {"out": "saiu para entrega", "delivered": f"foi entregue a {body.receiver.strip() or 'quem recebeu'}", "failed": "não foi entregue"}[body.type]
    extra = [body.note.strip(), f"danificado: {body.damaged.strip()}" if body.damaged.strip() else ""]
    text = " · ".join(x for x in (f"Cais Carga: {what} {clock(p, body.at)}".strip(), *extra) if x)
    await add_event(p, order["id"], "shipment", f"{text[:700]}. Falta acabar aqui: {reason}")
    await notify(p, {order.get("assignee_id")}, "status", f"{order['number']}: confirme a entrega. {reason}", order)
    return await record(p, body, "review", reason)


@router.get("/integration/cargo")
async def cargo_status(p: Principal = Depends(cargo_key)):
    return {"service": "woobzy", "company": p.tenant.get("name", ""), "expires_at": p.tenant["cargo_expires_at"]}


@router.post("/integration/cargo/runs")
async def cargo_runs(body: RunsIn, p: Principal = Depends(cargo_key)):
    await save_runs(p, body)
    return {"ok": True}


@router.post("/integration/cargo")
async def cargo_notice(body: CargoIn, p: Principal = Depends(cargo_key)):
    try:
        return await apply(p, body)
    except Review as problem:
        reason = str(problem)
    except HTTPException as problem:
        reason = str(problem.detail)
        if any(word in reason for word in RACE):
            raise HTTPException(503, "A encomenda estava a ser alterada. Tente de novo.") from problem
    return await ask_person(p, body, reason)
