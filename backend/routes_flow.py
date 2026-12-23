"""Alterações a uma encomenda em curso: cancelar partes, devolver, trocar, aprovar, dividir, juntar e reabrir."""
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from authz import Principal, forbid, not_found, require, tenant_members
from commercial import cents
from core import new_id, now_iso, valid_date
from fulfil import (add_credit, close_shipments, drop_quantity, find_line, fresh_or_409, give_back, lines_of,
                    move_stock, parts, products_of, r3, refund_due, save_order, settle_items, to_milli, today, trim_shipments)
from messages import queue_message
from policy import approver, euro, limit, line_amount, policy, snapshot, source_for, supplier_eta, shipping_fee, zone_for
from promise import promise, real_leads
from routes_orders import ItemIn, OrderIn, _create_order, add_event, editable_order, load_order, notify, order_holds
from uow import atomic, stock_enabled

router = APIRouter(prefix="/api")
Destination = Literal["stock", "supplier", "loss"]
Method = Literal["cash", "card", "transfer", "mbway", "multibanco", "other"]


class LineQty(BaseModel):
    line_id: str = Field(max_length=64)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)


def unique(lines):
    if len({line.line_id for line in lines}) != len(lines):
        raise HTTPException(422, "Há artigos repetidos.")


class CancelLinesIn(BaseModel):
    lines: list[LineQty] = Field(min_length=1, max_length=100)
    reason: str = Field(min_length=1, max_length=300)
    destination: Optional[Destination] = None
    settlement: Optional[Literal["refund", "credit"]] = None
    method: Method = "transfer"
    expected_updated_at: str


@router.post("/orders/{order_id}/cancel-lines")
@atomic
async def cancel_lines(order_id: str, body: CancelLinesIn, p: Principal = Depends(require("order:cancel"))):
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    unique(body.lines)
    if order.get("is_closed"):
        raise HTTPException(409, "A encomenda está fechada. Registe antes uma devolução.")
    if not body.reason.strip():
        raise HTTPException(422, "Indique o motivo.")
    items, log = lines_of(order), []
    catalog = await products_of(p, items)
    from routes_shipments import committed
    used = await committed(p, order_id, states=("out",))
    for entry in body.lines:
        item = find_line(items, entry.line_id)
        free = r3(item["qty"] - item["delivered_qty"] - used.get(item["line_id"], 0))
        if entry.qty > free and used.get(item["line_id"]):
            raise HTTPException(409, f"{item['name']}: há unidades numa entrega a caminho. Conclua-a primeiro.")
        await drop_quantity(p, order, item, r3(entry.qty), body.destination, catalog.get(item.get("product_id")))
        log.append({"line_id": item["line_id"], "name": item["name"], "qty": entry.qty, "unit_price": item["unit_price"],
                    "reason": body.reason.strip(), "destination": body.destination, "at": now_iso(), "by": p.name})
    items = [i for i in items if i["qty"] > 0]
    if not [i for i in items if not i.get("shipping")]:
        raise HTTPException(409, "Isto cancela a encomenda inteira. Use «Cancelar encomenda».")
    value = cents(order.get("total"))
    changes, push = settle_items(order, items), {}
    ceiling = limit(p, "cancel_cents")
    if ceiling is not None and value - cents(changes["total"]) > ceiling:
        raise HTTPException(403, f"O seu limite para cancelar é {euro(ceiling)}. Peça a um gestor.")
    over = refund_due(order, changes["total"])
    if over and not body.settlement:
        raise HTTPException(409, f"O cliente pagou {euro(over)} a mais. Escolha reembolso ou crédito.")
    if over:
        await give_back(p, order, over, body.settlement, body.method, "Artigos cancelados", changes, push)
    changes["cancelled_lines"] = [*(order.get("cancelled_lines") or []), *log]
    order = await save_order(p, order, changes, push=push)
    await add_event(p, order_id, "cancelled_lines", "Cancelado: " + ", ".join(f"{x['qty']:g} × {x['name']}" for x in log) +
                    f" · {body.reason.strip()}" + (f" · {euro(over)} devolvidos" if over else ""), reason=body.reason.strip())
    await trim_shipments(p, order)
    from routes_shipments import after_reception
    await after_reception(p, order)
    return {"ok": True, "refund_cents": over}


class ReturnLine(LineQty):
    condition: Literal["good", "damaged"] = "good"


class ReturnIn(BaseModel):
    lines: list[ReturnLine] = Field(min_length=1, max_length=100)
    reason: str = Field(min_length=1, max_length=300)
    destination: Destination
    settlement: Literal["refund", "credit", "none", "exchange"]
    method: Method = "transfer"
    exchange_items: list[ItemIn] = Field(default_factory=list, max_length=100)
    request_id: str = Field(min_length=16, max_length=64)
    expected_updated_at: str


@router.post("/orders/{order_id}/returns")
@atomic
async def register_return(order_id: str, body: ReturnIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    if any(m.get("request_id") == body.request_id for m in order.get("return_movements") or []):
        return {"ok": True}
    fresh_or_409(order, body.expected_updated_at)
    unique(body.lines)
    if order.get("cancellation"):
        raise HTTPException(409, "Uma encomenda cancelada não aceita devoluções.")
    if not body.reason.strip():
        raise HTTPException(422, "Indique o motivo da devolução.")
    if body.settlement == "exchange" and not body.exchange_items:
        raise HTTPException(422, "Indique os artigos que o cliente leva em troca.")
    if body.destination == "stock" and any(line.condition == "damaged" for line in body.lines):
        raise HTTPException(422, "Um artigo danificado não pode voltar ao stock para venda.")
    items, value, names = lines_of(order), 0, []
    catalog = await products_of(p, items)
    factor = 1 - float(order.get("discount_pct") or 0) / 100
    for entry in body.lines:
        item = find_line(items, entry.line_id)
        room = r3(item["delivered_qty"] - (item.get("returned_qty") or 0))
        if entry.qty > room:
            raise HTTPException(422, f"{item['name']}: só pode devolver até {room:g}.")
        item["returned_qty"] = r3((item.get("returned_qty") or 0) + entry.qty)
        value += cents(float(line_amount({**item, "qty": entry.qty})) * (1 if item.get("shipping") else factor))
        names.append(f"{entry.qty:g} × {item['name']}")
        if body.destination == "stock" and stock_enabled() and order.get("location_id") and not item.get("service"):
            for product_id, factor_qty in parts(catalog.get(item.get("product_id"))):
                await move_stock(p, product_id, order["location_id"], "return_in", to_milli(entry.qty * factor_qty),
                                 order_id=order_id, line_id=item["line_id"], note="Devolução do cliente")
    value = min(value, cents(order["total"]) - (order.get("returned_cents") or 0))
    changes, push = {"items": items, "returned_cents": (order.get("returned_cents") or 0) + value}, {}
    paid_over = max(0, order.get("paid_cents", 0) - (cents(order["total"]) - changes["returned_cents"]))
    if paid_over and body.settlement == "none":
        raise HTTPException(409, f"O cliente pagou estes artigos. Escolha como devolver {euro(paid_over)}.")
    given = 0
    if body.settlement in ("refund", "credit"):
        given = await give_back(p, order, paid_over, body.settlement, body.method, "Devolução", changes, push)
    push["return_movements"] = {"id": new_id(), "request_id": body.request_id, "item": ", ".join(names), "qty": sum(x.qty for x in body.lines),
                                "lines": [x.model_dump() for x in body.lines], "reason": body.reason.strip(), "destination": body.destination,
                                "settlement": body.settlement, "value_cents": value, "at": now_iso(), "by": p.name}
    exchange = None
    if body.settlement == "exchange":
        exchange = await make_exchange(p, order, body, paid_over, changes, push)
        push["return_movements"]["exchange_id"] = exchange["id"]
    await save_order(p, order, changes, push=push)
    await add_event(p, order_id, "return", f"Devolução: {', '.join(names)} · {body.reason.strip()}" +
                    (f" · {euro(given)} {'em crédito' if body.settlement == 'credit' else 'reembolsados'}" if given else "") +
                    (f" · troca na encomenda {exchange['number']}" if exchange else ""), reason=body.reason.strip())
    return {"ok": True, "refund_cents": given, "exchange": exchange and {"id": exchange["id"], "number": exchange["number"]}}


async def make_exchange(p, order, body, paid_over, changes, push):
    """A troca é uma encomenda nova, já paga com o valor do que voltou. Só a diferença muda de mãos."""
    if not p.can("order:create"):
        forbid()
    statuses = p.tenant["statuses"]
    new = await _create_order(OrderIn(
        title=f"Troca · {order['title']}"[:160], customer_id=order.get("customer_id"), customer_contact=order.get("customer_contact"),
        location_id=order.get("location_id"), items=body.exchange_items, status_id=next(s["id"] for s in statuses if not s["closed"]),
        priority_id=order["priority_id"], delivery_required=order.get("delivery_required"), delivery_address=order.get("delivery_address", ""),
        due_date=today(p, 7), request_id=("tr-" + body.request_id)[:64], reference=order["number"], custom=order.get("custom") or {}), p)
    moved = min(paid_over, cents(new["total"]))
    links = {"exchange_of": order["id"]}
    fresh = await p.repo("orders").find_one({"id": new["id"]})
    extra = None
    if moved:
        links["paid_cents"] = fresh.get("paid_cents", 0) + moved
        extra = {"payment_movements": {"id": new_id(), "kind": "payment", "purpose": "standard", "amount_cents": moved, "method": "other",
                                       "reference": f"Troca de {order['number']}", "at": now_iso(), "by": p.name}}
    await save_order(p, fresh, links, push=extra, scope=False)
    if paid_over:
        changes["paid_cents"] = order.get("paid_cents", 0) - paid_over
        push["payment_movements"] = {"id": new_id(), "kind": "refund", "purpose": "standard", "amount_cents": paid_over, "method": "other",
                                     "reference": f"Troca para {new['number']}", "at": now_iso(), "by": p.name}
        if paid_over > moved:
            if order.get("customer_id"):
                await add_credit(p, order["customer_id"], paid_over - moved, f"Diferença da troca {order['number']}", order["id"])
            else:
                raise HTTPException(409, f"Sobram {euro(paid_over - moved)}. Associe um cliente registado para guardar o crédito ou use reembolso.")
    return new


class Expected(BaseModel):
    expected_updated_at: str


class ApprovalIn(Expected):
    approve: bool
    note: str = Field("", max_length=300)


@router.post("/orders/{order_id}/approval")
@atomic
async def approval(order_id: str, body: ApprovalIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    state = order.get("approval") or {}
    if state.get("state") != "pending":
        raise HTTPException(409, "Esta encomenda não está à espera de aprovação.")
    ceiling = limit(p, "discount_pct")
    if not approver(p) or ceiling is not None and state.get("discount_pct", 0) > ceiling:
        forbid("Só alguém com limite superior pode aprovar esta encomenda.")
    if body.approve:
        await save_order(p, order, {"approval": {**state, "state": "approved", "approved_by": p.name, "approved_at": now_iso()}})
    else:
        if not body.note.strip():
            raise HTTPException(422, "Explique o que deve ser corrigido.")
        await save_order(p, order, {"approval": {**state, "note": body.note.strip()}})
    await add_event(p, order_id, "approval", ("Aprovada" if body.approve else "Aprovação recusada") + (f" · {body.note.strip()}" if body.note.strip() else ""))
    await notify(p, {order.get("assignee_id"), order.get("created_by")}, "status",
                 f"{order['number']} " + ("foi aprovada" if body.approve else f"precisa de correção: {body.note.strip()}"), order)
    return {"ok": True}


class ConfirmIn(Expected):
    channel: Literal["phone", "email", "presence", "other"] = "phone"


@router.post("/orders/{order_id}/confirm")
@atomic
async def confirm(order_id: str, body: ConfirmIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    if order.get("is_closed"):
        raise HTTPException(409, "A encomenda está fechada.")
    again = bool(order.get("confirmation"))
    order = await save_order(p, order, {"confirmation": {"at": now_iso(), "by": p.name, "channel": body.channel, "snapshot": snapshot(order)}})
    await add_event(p, order_id, "confirmed", "Alterações confirmadas pelo cliente" if again else "Confirmada pelo cliente")
    if not again:
        await queue_message(p, order, "confirmed")
    return {"ok": True}


class ReopenIn(Expected):
    reason: str = Field(min_length=1, max_length=300)


@router.post("/orders/{order_id}/reopen")
@atomic
async def reopen(order_id: str, body: ReopenIn, p: Principal = Depends(require("order:cancel"))):
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    if not order.get("is_closed"):
        raise HTTPException(409, "A encomenda já está aberta.")
    if order.get("cancellation"):
        raise HTTPException(409, "Uma encomenda cancelada mantém-se no arquivo. Pode criar uma nova a partir dela.")
    if not body.reason.strip():
        raise HTTPException(422, "Indique o motivo.")
    status = [s for s in p.tenant["statuses"] if not s["closed"]][-1]
    order = await save_order(p, order, {"status_id": status["id"], "is_closed": False, "closed_at": None, "stage_entered_at": now_iso()})
    await add_event(p, order_id, "reopened", f"Reaberta: {body.reason.strip()}", reason=body.reason.strip())
    await notify(p, {order.get("assignee_id")}, "status", f"{order['number']} foi reaberta: {body.reason.strip()}", order)
    return {"ok": True}


class SplitIn(Expected):
    lines: list[LineQty] = Field(min_length=1, max_length=100)
    due_date: Optional[str] = Field(None, max_length=10)


def plain_item(item, qty):
    return ItemIn(**{k: item.get(k) for k in ("product_id", "supplier_id", "name", "supplier_due", "vat_rate", "performer_id", "details")},
                  sku=item.get("sku") or "", ean13=item.get("ean13") or "", unit_price=item["unit_price"],
                  discount_pct=item.get("discount_pct") or 0, qty=qty)


async def move_allocations(p, source, line_id, target, target_line, qty):
    """A compra já feita acompanha o artigo para a nova encomenda."""
    query = {"state": {"$in": ["draft", "sent", "confirmed", "partial"]}, "lines.allocations.order_id": source}
    for purchase in await p.repo("purchases").find(query, limit=200):
        changed = False
        for line in purchase["lines"]:
            for part in list(line["allocations"]):
                free = r3(part["qty"] - part.get("received", 0))
                if part["order_id"] == source and part["line_id"] == line_id and free > 0 and qty > 0:
                    take = min(free, qty)
                    part["qty"], qty, changed = r3(part["qty"] - take), r3(qty - take), True
                    line["allocations"].append({"order_id": target["id"], "line_id": target_line, "number": target["number"], "qty": take, "received": 0})
            line["allocations"] = [a for a in line["allocations"] if a["qty"] > 0]
        if changed:
            await p.repo("purchases").update_one({"id": purchase["id"], "updated_at": purchase["updated_at"]},
                                                 {"$set": {"lines": purchase["lines"], "updated_at": now_iso()}})


@router.post("/orders/{order_id}/split", status_code=201)
@atomic
async def split(order_id: str, body: SplitIn, p: Principal = Depends(require("order:create"))):
    """Separa o que ainda não chegou, para o resto poder seguir."""
    order = await editable_order(p, order_id)
    fresh_or_409(order, body.expected_updated_at)
    unique(body.lines)
    if order.get("is_closed"):
        raise HTTPException(409, "A encomenda está fechada.")
    if body.due_date and not valid_date(body.due_date):
        raise HTTPException(422, "Indique um prazo válido.")
    if await order_holds(p, order_id) and any(h["order_id"] == order_id and h["quantity"] for led in await order_holds(p, order_id) for h in led["holds"]):
        raise HTTPException(409, "Liberte as reservas de stock antes de dividir a encomenda.")
    items, moved = lines_of(order), []
    from routes_shipments import committed
    used = await committed(p, order_id, states=("out",))
    for entry in body.lines:
        item = find_line(items, entry.line_id)
        base = item["delivered_qty"] if item.get("service") else max(item["received_qty"], item["delivered_qty"] + used.get(item["line_id"], 0))
        room = r3(item["qty"] - base)
        if item.get("shipping") or entry.qty > room:
            raise HTTPException(409, f"{item['name']}: só pode separar {room:g} por receber.")
        moved.append((item, entry.qty))
    new = await _create_order(OrderIn(
        title=order["title"], customer_id=order.get("customer_id"), customer_contact=order.get("customer_contact"),
        location_id=order.get("location_id"), supplier_id=order.get("supplier_id"), reference=order.get("reference", ""),
        items=[plain_item(i, q) for i, q in moved], status_id=next(s["id"] for s in p.tenant["statuses"] if not s["closed"]),
        priority_id=order["priority_id"], assignee_id=order.get("assignee_id"), due_date=body.due_date or order.get("due_date"),
        delivery_required=order.get("delivery_required"), delivery_address=order.get("delivery_address", ""),
        discount_pct=order.get("discount_pct") or 0, custom=order.get("custom") or {}), p)
    for (item, qty), created in zip(moved, new["items"]):
        await move_allocations(p, order_id, item["line_id"], new, created["line_id"], qty)
        item["qty"] = r3(item["qty"] - qty)
        if item.get("service"):
            item["received_qty"] = item["qty"]
    items = [i for i in items if i["qty"] > 0]
    if not [i for i in items if not i.get("shipping")]:
        raise HTTPException(409, "Deixe pelo menos um artigo na encomenda original.")
    changes = settle_items(order, items)
    fresh = await p.repo("orders").find_one({"id": new["id"]})
    links, extra, push = {"split_from": order_id, "approval": order.get("approval") if fresh.get("approval") else None}, None, {}
    over = refund_due(order, changes["total"])
    if over:  # o que foi pago pelos artigos separados vai com eles
        part = min(over, cents(new["total"]))
        links["paid_cents"] = part
        extra = {"payment_movements": {"id": new_id(), "kind": "payment", "purpose": "standard", "amount_cents": part, "method": "other",
                                       "reference": f"Transferido de {order['number']}", "at": now_iso(), "by": p.name}}
        changes["paid_cents"] = order["paid_cents"] - over
        push["payment_movements"] = {"id": new_id(), "kind": "refund", "purpose": "standard", "amount_cents": over, "method": "other",
                                     "reference": f"Transferido para {new['number']}", "at": now_iso(), "by": p.name}
        if over != part:
            raise HTTPException(409, "O valor pago não cabe nos artigos separados. Regularize primeiro o pagamento.")
    await save_order(p, fresh, links, push=extra, scope=False)
    order = await save_order(p, order, changes, push=push)
    await add_event(p, order_id, "updated", f"Dividida: {len(moved)} artigo(s) passaram para {new['number']}")
    await trim_shipments(p, order)
    from routes_shipments import after_reception
    await after_reception(p, order)
    return {"id": new["id"], "number": new["number"]}


class MergeIn(Expected):
    source_id: str = Field(max_length=64)


@router.post("/orders/{order_id}/merge")
@atomic
async def merge(order_id: str, body: MergeIn, p: Principal = Depends(require("order:cancel"))):
    order, other = await editable_order(p, order_id), await editable_order(p, body.source_id)
    fresh_or_409(order, body.expected_updated_at)
    if order_id == body.source_id or not order.get("customer_id") or order.get("customer_id") != other.get("customer_id"):
        raise HTTPException(409, "Só pode juntar encomendas diferentes do mesmo cliente.")
    if order.get("is_closed") or other.get("is_closed") or (order.get("location_id") != other.get("location_id")):
        raise HTTPException(409, "As duas encomendas têm de estar abertas e no mesmo estabelecimento.")
    if bool(order.get("delivery_required")) != bool(other.get("delivery_required")) or (order.get("discount_pct") or 0) != (other.get("discount_pct") or 0):
        raise HTTPException(409, "As duas encomendas têm entrega ou desconto diferente. Acerte-as primeiro.")
    moving = [i for i in lines_of(other) if not i.get("shipping")]
    if other.get("paid_cents") or await order_holds(p, other["id"]) or any(i["delivered_qty"] or (i["received_qty"] and not i.get("service")) for i in moving):
        raise HTTPException(409, f"{other['number']} já tem pagamentos, reservas ou artigos recebidos. Junte no sentido contrário.")
    items = lines_of(order)
    if len(items) + len(moving) > 100:
        raise HTTPException(409, "O conjunto ultrapassa 100 artigos.")
    status = next((s for s in p.tenant["statuses"] if s["closed"] and s["name"].lower().startswith("cancelad")), None)
    if not status:
        raise HTTPException(409, "Configure um estado final chamado Cancelada.")
    for item in moving:
        await move_allocations(p, other["id"], item["line_id"], order, item["line_id"], item["qty"])
    from policy import order_amount
    items += moving
    due = min(filter(None, [order.get("due_date"), other.get("due_date")]), default=None)
    from core import NO_DUE
    await save_order(p, order, {**settle_items(order, items), "total": cents(order_amount(items, order.get("discount_pct"))) / 100,
                                "due_date": due, "due_sort": due or NO_DUE, "search": f"{order.get('search', '')} {other.get('search', '')}"[:4000]})
    await close_shipments(p, other["id"], f"Junta a {order['number']}")
    now = now_iso()
    await save_order(p, other, {"status_id": status["id"], "is_closed": True, "closed_at": now, "merged_into": order_id, "cancellation": {
        "reason": f"Junta à encomenda {order['number']}", "at": now, "by": p.name, "by_id": p.user_id,
        "from_version": other["updated_at"], "previous_status_id": other["status_id"]}})
    await add_event(p, order_id, "updated", f"Recebeu {len(moving)} artigo(s) de {other['number']}")
    return {"ok": True}


# Disponibilidade e prazo antes de gravar ------------------------------------------------------------------
class PlanIn(BaseModel):
    items: list[ItemIn] = Field(max_length=100)
    location_id: Optional[str] = Field(None, max_length=64)
    customer_id: Optional[str] = Field(None, max_length=64)
    delivery_required: Optional[bool] = None
    delivery_address: str = Field("", max_length=500)


@router.post("/order-assistance/plan")
async def plan(body: PlanIn, p: Principal = Depends(require("order:create"))):
    from fulfil import available
    now, items = today(p), [i.model_dump() for i in body.items]
    catalog = await products_of(p, items)
    suppliers = {s["id"]: s for s in await p.repo("suppliers").find({}, limit=2000)}
    left, rows, unknown = {}, [], False
    for index, item in enumerate(items):
        product = catalog.get(item.get("product_id"))
        if product and product.get("type") == "service":
            continue
        have = 0
        if product and body.location_id and stock_enabled():
            if product["id"] not in left:
                left[product["id"]] = await available(p, product, body.location_id)
            have = min(left[product["id"]], item["qty"])
            left[product["id"]] = r3(left[product["id"]] - have)
        buy, eta, supplier, other = r3(item["qty"] - have), None, None, None
        if buy:
            supplier = suppliers.get(item.get("supplier_id") or (product or {}).get("supplier_id"))
            source = source_for(product or {}, (supplier or {}).get("id"))
            eta = supplier_eta(supplier, now, (source or {}).get("lead_days")) if supplier else None
            options = [(supplier_eta(suppliers[s["supplier_id"]], now, s.get("lead_days")), suppliers[s["supplier_id"]]["name"])
                       for s in (product or {}).get("sources") or [] if s["supplier_id"] in suppliers and s["supplier_id"] != (supplier or {}).get("id")]
            options = sorted(o for o in options if o[0])
            if options and (not eta or options[0][0] < eta):
                other = {"name": options[0][1], "eta": options[0][0]}
            unknown = unknown or not eta
        rows.append({"index": index, "name": item["name"], "in_stock": have, "to_buy": buy, "eta": eta,
                     "supplier": (supplier or {}).get("name", ""), "supplier_id": (supplier or {}).get("id"), "alternative": other})
    goods = sum(cents(line_amount(i)) for i in items)
    zone = zone_for(p.tenant, body.delivery_address) if body.delivery_required else None
    customer = None
    if body.customer_id:
        from routes_people import customer_finance
        customer = await customer_finance(p, body.customer_id)
    buying = [r["supplier_id"] for r in rows if r["to_buy"] and r["supplier_id"]]
    past = await p.repo("orders").find({"items.supplier_id": {"$in": buying}}, sort=[("created_at", -1)], limit=200,
                                       projection={"created_at": 1, "items": 1}) if buying else []
    capacity, booked = policy(p.tenant)["daily_orders"], {}
    if capacity:
        for order in await p.repo("orders").find({"is_closed": False, "delivery_completed": {"$ne": True}, "due_date": {"$gte": now}}, projection={"due_date": 1}, limit=5000):
            booked[order["due_date"]] = booked.get(order["due_date"], 0) + 1
    making = max([int((catalog.get(i.get("product_id")) or {}).get("make_days") or 0) for i in items] or [0])
    chosen = promise([r for r in rows], now, leads=real_leads(past, now), make_days=making, booked=booked, capacity=capacity)
    if not rows and making:
        chosen = promise([{"to_buy": 0}], now, make_days=making, booked=booked, capacity=capacity)
    from cargo_runs import near_days
    near = await near_days(p, body.delivery_address, now, chosen["date"] if rows or making else None) if body.delivery_required else []
    return {"near": near, "lines": rows, "suggested_due": chosen["date"], "due_reasons": chosen["reasons"], "unknown_lead": unknown,
            "can_use_stock": any(r["in_stock"] for r in rows), "zone": zone and {"name": zone["name"], "fee_cents": shipping_fee(zone, goods)},
            "customer": customer}


# Tarefas -----------------------------------------------------------------------------------------------------
class TaskIn(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    due: Optional[str] = Field(None, max_length=10)
    assignee_id: Optional[str] = Field(None, max_length=64)
    required: bool = False


@router.post("/orders/{order_id}/tasks", status_code=201)
async def add_task(order_id: str, body: TaskIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    if not body.title.strip() or (body.due and not valid_date(body.due)):
        raise HTTPException(422, "Indique a tarefa e uma data válida.")
    if body.assignee_id and not any(m["user_id"] == body.assignee_id for m in await tenant_members(p.tenant_id)):
        raise HTTPException(422, "Escolha uma pessoa da equipa.")
    if await p.repo("order_tasks").count({"order_id": order_id}) >= 100:
        raise HTTPException(409, "A encomenda já tem 100 tarefas.")
    task = {"id": new_id(), "order_id": order_id, "title": body.title.strip(), "due": body.due or None, "required": body.required,
            "assignee_id": body.assignee_id or order.get("assignee_id"), "done": False, "created_at": now_iso(), "created_by": p.user_id}
    await p.repo("order_tasks").insert(task)
    await notify(p, {task["assignee_id"]}, "assigned", f"Tarefa em {order['number']}: {task['title']}", order)
    return {"id": task["id"]}


class TaskState(BaseModel):
    done: bool


@router.post("/tasks/{task_id}")
async def set_task(task_id: str, body: TaskState, p: Principal = Depends(require("order:update"))):
    task = await p.repo("order_tasks").find_one({"id": task_id})
    if not task:
        not_found("Tarefa")
    order = await load_order(p, task["order_id"])
    if task.get("assignee_id") != p.user_id and not p.can_edit(order):
        forbid()
    await p.repo("order_tasks").update_one({"id": task_id}, {"$set": {"done": body.done, "done_at": now_iso() if body.done else None, "done_by": p.name}})
    await add_event(p, order["id"], "task", ("Tarefa concluída: " if body.done else "Tarefa reaberta: ") + task["title"])
    return {"ok": True}


@router.delete("/tasks/{task_id}")
async def drop_task(task_id: str, p: Principal = Depends(require("order:update"))):
    task = await p.repo("order_tasks").find_one({"id": task_id})
    if not task:
        not_found("Tarefa")
    await editable_order(p, task["order_id"])
    await p.repo("order_tasks").remove({"id": task_id}, p.user_id)
    return {"ok": True}


@router.get("/tasks")
async def my_tasks(p: Principal = Depends(require("order:read"))):
    rows = await p.repo("order_tasks").find({"assignee_id": p.user_id, "done": {"$ne": True}}, sort=[("due", 1)], limit=100)
    orders = {o["id"]: o for o in await p.repo("orders").find({"id": {"$in": [r["order_id"] for r in rows]}, "is_closed": False}, limit=100)}
    return {"items": [{"id": r["id"], "title": r["title"], "due": r.get("due"), "order_id": r["order_id"], "number": orders[r["order_id"]]["number"]}
                      for r in rows if r["order_id"] in orders]}
