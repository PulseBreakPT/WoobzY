"""Encomendas: lista com filtros, ficha, histórico, notas e documentos."""

from typing import Any, Optional
from decimal import Decimal, ROUND_HALF_UP
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, Field, field_validator, model_validator
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from commercial import payment_summary, cents, location_name, outstanding_orders_filter
from decision import decide, line_amounts, require_recorded_delivery
from inventory_orders import order_holds, release_cancelled_stock, validate_stock_links
from advanced import attention, estimate, anomaly
from starlette.concurrency import run_in_threadpool

from authz import DEFAULT_NOTIFY, Principal, forbid, not_found, require, tenant_members
from core import NO_DUE, db, day, fold, new_id, now_iso, valid_date
from storage import APP_NAME, MIME_TYPES, extension, get_object, put_object, storage_error
from catalog_codes import validate_ean13
from operational import progress, validate_progress, risk, rules, success_status, cancellation_status, workload

from contact_search import order_search_parts

router = APIRouter(prefix="/api")
MAX_DOCUMENT = 15 * 1024 * 1024
SORTS = {
    "due": [("is_closed", 1), ("due_sort", 1), ("priority_rank", -1), ("updated_at", -1)],
    "priority": [("is_closed", 1), ("priority_rank", -1), ("due_sort", 1)],
    "updated": [("updated_at", -1)],
    "created": [("created_at", -1)],
    "number": [("seq", -1)],
}


def locked_quantity(item: dict) -> float:
    """Quantidade que já prende a linha: a recebida ou, num serviço, a realizada."""
    return item.get("delivered_qty" if item.get("service") else "received_qty", 0) or 0


class ItemIn(BaseModel):
    line_id: Optional[str] = Field(None, max_length=64)
    supplier_due: Optional[str] = None
    product_id: Optional[str] = Field(None, max_length=64)
    sku: str = Field("", max_length=40)
    ean13: str = Field("", max_length=13)
    supplier_id: Optional[str] = Field(None, max_length=64)
    name: str = Field(min_length=1, max_length=160)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)
    unit_price: float = Field(0, ge=0, le=1_000_000_000, allow_inf_nan=False)

    @field_validator("name", mode="before")
    @classmethod
    def clean_name(cls, value):
        return value.strip() if isinstance(value, str) else value


class OrderContactIn(BaseModel):
    first_name: str = Field("", max_length=120)
    last_name: str = Field("", max_length=120)
    phone: str = Field("", max_length=32)
    email: str = Field("", max_length=120)
    is_company: bool = False
    company_name: str = Field("", max_length=120)

    @field_validator("first_name", "last_name", "phone", "email", "company_name", mode="before")
    @classmethod
    def clean_contact_text(cls, value):
        return value.strip() if isinstance(value, str) else value

    @field_validator("email")
    @classmethod
    def check_contact_email(cls, value):
        import re
        if value and not re.fullmatch(r"[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+", value):
            raise ValueError("Indique um email válido para o contacto.")
        return value

    @model_validator(mode="after")
    def check_company_name(self):
        if self.is_company and not self.company_name:
            raise ValueError("Indique o nome da empresa.")
        if not self.is_company:
            self.company_name = ""
        return self


def contact_name(contact):
    if not contact:
        return ""
    return contact.get("company_name") or " ".join(
        name for name in (contact.get("first_name"), contact.get("last_name")) if name)


class OrderIn(BaseModel):
    location_id: Optional[str] = Field(None, max_length=64)
    request_id: Optional[str] = Field(None, min_length=16, max_length=64)
    expected_updated_at: Optional[str] = Field(None, max_length=64)
    title: str = Field(min_length=1, max_length=160)
    customer_id: Optional[str] = Field(None, max_length=64)
    customer_contact: Optional[OrderContactIn] = None
    supplier_id: Optional[str] = Field(None, max_length=64)
    reference: str = Field("", max_length=80)
    items: list[ItemIn] = Field(default_factory=list, max_length=100)
    total: Optional[float] = Field(None, ge=0, le=10_000_000_000, allow_inf_nan=False)
    status_id: str
    priority_id: str
    assignee_id: Optional[str] = Field(None, max_length=64)
    due_date: Optional[str] = None
    delivery_from: Optional[str] = Field(None, max_length=5)
    delivery_to: Optional[str] = Field(None, max_length=5)
    delivery_required: Optional[bool] = None
    delivery_completed: Optional[bool] = None
    delivery_address: str = Field("", max_length=500)
    notes: str = Field("", max_length=4000)
    custom: dict[str, Any] = Field(default_factory=dict)
    followup: str = Field("", max_length=600)
    commercial_commitment: Optional[bool] = None

    @field_validator("title", mode="before")
    @classmethod
    def clean_title(cls, value):
        return value.strip() if isinstance(value, str) else value


class StatusChange(BaseModel):
    status_id: str
    expected_updated_at: Optional[str] = Field(None, max_length=64)


class CompleteOrderIn(BaseModel):
    status_id: str = Field(min_length=1, max_length=64)
    expected_updated_at: str = Field(min_length=1, max_length=64)


class CancelOrderIn(BaseModel):
    reason: str = Field(min_length=1, max_length=400)
    expected_updated_at: str = Field(min_length=1, max_length=64)


class ProgressIn(BaseModel):
    index: int = Field(ge=0, le=99)
    received_qty: float = Field(ge=0, allow_inf_nan=False)
    delivered_qty: float = Field(ge=0, allow_inf_nan=False)
    expected_updated_at: str


class NoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=600)


DOCUMENT_FIELDS = ("id", "order_id", "filename", "content_type", "size", "uploaded_by_name", "created_at")


def _document_view(record: dict) -> dict:
    return {k: record.get(k) for k in DOCUMENT_FIELDS}


def _by_id(items: list, item_id: str):
    return next((i for i in items if i["id"] == item_id), None)


async def _names(p: Principal, collection: str, ids) -> dict:
    ids = [i for i in set(ids) if i]
    if not ids:
        return {}
    rows = await p.repo(collection).find({"id": {"$in": ids}}, projection={"id": 1, "name": 1})
    return {r["id"]: r["name"] for r in rows}


async def decorate(p: Principal, orders: list) -> list:
    """Junta os nomes legíveis e indica se quem pede pode alterar cada encomenda."""
    customers = await _names(p, "customers", (o.get("customer_id") for o in orders))
    supplier_ids = [o.get("supplier_id") for o in orders]
    supplier_ids += [item.get("supplier_id") for order in orders for item in order.get("items", [])]
    suppliers = await _names(p, "suppliers", supplier_ids)
    members = {m["user_id"]: m["name"] for m in await tenant_members(p.tenant_id)}
    today, settings = day(p.tenant.get("timezone", "Europe/Lisbon")), rules(p.tenant)
    for order in orders:
        for key in ("search", "tenant_id", "due_sort", "demo"):
            order.pop(key, None)
        order["customer_name"] = customers.get(order.get("customer_id"), "") or contact_name(order.get("customer_contact"))
        order["supplier_name"] = suppliers.get(order.get("supplier_id"), "")
        order["assignee_name"] = members.get(order.get("assignee_id"), "Responsável removido" if order.get("assignee_id") else "")
        order["created_by_name"] = members.get(order.get("created_by"), "")
        order["can_edit"] = p.can_edit(order)
        if order.get("cancellation"):
            order["cancellation"] = {key: order["cancellation"][key] for key in ("at", "by", "reason")}
        order["location_name"] = location_name(p.tenant, order.get("location_id"))
        order["payment"] = payment_summary(order)
        order["items"] = progress(order.get("items", []), order.get("delivery_completed", False))
        status = _by_id(p.tenant["statuses"], order["status_id"]) or {}
        order["attention"] = attention(order, today, settings)
        order["operational"] = risk(order, today, settings)
        order["decision"] = decide(order, today, settings, status=status, priorities=p.tenant["priorities"])
        for line in order["items"]:
            line["quantity_state"] = line_amounts(line)
        order.pop("payment_movements", None)
        order.pop("return_movements", None)
        if success_status(_by_id(p.tenant["statuses"], order["status_id"]) or {}) and not order.get("delivery_completed"):
            order["operational"] = {"level": "high", "reason": "Estado final sem entrega confirmada", "action": "Rever o estado e confirmar a entrega apenas se efetuada."}
        for item in order.get("items", []):
            item.setdefault("supplier_id", order.get("supplier_id"))
            item["supplier_name"] = suppliers.get(item.get("supplier_id"), item.get("supplier_name", ""))
        order["supplier_names"] = list(dict.fromkeys(i["supplier_name"] for i in order.get("items", []) if i.get("supplier_name")))
    return orders


async def load_order(p: Principal, order_id: str) -> dict:
    """Só devolve encomendas visíveis para quem pede; as restantes respondem 404."""
    order = await p.repo("orders").find_one({"$and": [{"id": order_id}, p.order_scope()]})
    if order is None:
        not_found("Encomenda")
    return order


async def editable_order(p: Principal, order_id: str) -> dict:
    order = await load_order(p, order_id)
    if not p.can_edit(order):
        forbid("Só pode alterar as encomendas que lhe estão atribuídas.")
    return order


async def add_event(p: Principal, order_id: str, kind: str, text: str, *, changes=None, reason="", origin="api"):
    event = {"id": new_id(), "order_id": order_id, "kind": kind, "text": text,
             "user_id": p.user_id, "user_name": p.name, "at": now_iso(), "origin": origin}
    if changes:
        event["changes"] = changes
    if reason:
        event["reason"] = reason
    await p.repo("order_events").insert(event)


async def notify(p: Principal, recipients: set, pref: str, text: str, order: dict):
    targets = [r for r in recipients if r and r != p.user_id]
    if not targets:
        return
    users = await db.users.find({"tenant_id": p.tenant_id, "user_id": {"$in": targets}},
                                {"_id": 0, "user_id": 1, "notify": 1}).to_list(100)
    await p.repo("notifications").insert_many([
        {"id": new_id(), "user_id": u["user_id"], "kind": pref, "text": text, "order_id": order["id"],
         "read": False, "created_at": now_iso()}
        for u in users if {**DEFAULT_NOTIFY, **(u.get("notify") or {})}.get(pref, True)])


def _custom_values(p: Principal, values: dict) -> dict:
    clean = {}
    for field in p.tenant.get("custom_fields", []):
        value = values.get(field["id"])
        text = "" if value is None else str(value).strip()
        if not text:
            if field["required"]:
                raise HTTPException(422, f"Preencha o campo «{field['label']}».")
            continue
        if field["type"] == "number":
            try:
                clean[field["id"]] = float(text.replace(",", "."))
            except ValueError:
                raise HTTPException(422, f"O campo «{field['label']}» tem de ser um número.")
        elif field["type"] == "date":
            if not valid_date(text):
                raise HTTPException(422, f"O campo «{field['label']}» tem de ser uma data.")
            clean[field["id"]] = text
        elif field["type"] == "select":
            if text not in field["options"]:
                raise HTTPException(422, f"Escolha uma opção válida em «{field['label']}».")
            clean[field["id"]] = text
        else:
            clean[field["id"]] = text[:300]
    return clean


async def order_fields(p: Principal, body: OrderIn, old: Optional[dict]) -> tuple[dict, dict]:
    """Valida o pedido contra a configuração da empresa. Devolve os campos e os nomes para o histórico."""
    tenant, enabled = p.tenant, p.tenant.get("fields", {})
    status = _by_id(tenant["statuses"], body.status_id)
    priority = _by_id(tenant["priorities"], body.priority_id)
    if not status or not priority:
        raise HTTPException(422, "Estado ou prioridade inválidos.")
    if cancellation_status(status) and (not old or old.get("status_id") != status["id"]):
        raise HTTPException(422, "Use a ação Cancelar encomenda para indicar o motivo.")
    if body.due_date and not valid_date(body.due_date):
        raise HTTPException(422, "Indique um prazo válido.")
    customer = await p.repo("customers").find_one({"id": body.customer_id}) if body.customer_id else None
    if body.customer_id and not customer:
        not_found("Cliente")
    supplier_id = body.supplier_id if enabled.get("supplier", True) else (old or {}).get("supplier_id")
    supplier = await p.repo("suppliers").find_one({"id": supplier_id}) if supplier_id else None
    if body.supplier_id and enabled.get("supplier", True) and not supplier:
        not_found("Fornecedor")
    location_id = body.location_id if "location_id" in body.model_fields_set else (old or {}).get("location_id")
    member_rows = await tenant_members(p.tenant_id)
    members = {m["user_id"]: m["name"] for m in member_rows}
    if p.can_assign():
        assignee_id = body.assignee_id or (old or {}).get("assignee_id") or p.user_id
        if assignee_id and assignee_id not in members:
            not_found("Responsável")
        if assignee_id != (old or {}).get("assignee_id") and not any(m["user_id"]==assignee_id and m.get("can_receive_orders",True) for m in member_rows):
            raise HTTPException(422,"Escolha uma pessoa com autorização para tratar encomendas.")
    else:  # quem não pode atribuir fica com as suas encomendas e não muda as dos outros
        assignee_id = old.get("assignee_id") if old else (p.user_id if p.can("order:update") else None)
    if old is None and p.can_assign() and not body.assignee_id and rules(tenant)["auto_assign"] and members:
        opened = await p.repo("orders").find({"is_closed": False}, limit=10000)
        loads = {m["user_id"]:0.0 for m in member_rows if m.get("can_receive_orders",True) and (m.get("role")!="member" or not m.get("location_ids") or location_id in m["location_ids"])}
        for order in opened:
            if order.get("assignee_id") in loads:
                loads[order["assignee_id"]] += workload(order, day(tenant.get("timezone", "Europe/Lisbon")))
        if loads:
            assignee_id = min(loads, key=lambda uid: (loads[uid], members[uid].casefold(), uid))
    items = [i.model_dump() for i in body.items] if enabled.get("items", True) else (old or {}).get("items", [])
    item_suppliers = await _names(p, "suppliers", (i.get("supplier_id") for i in items))
    for index, item in enumerate(items, 1):
        item["name"] = item["name"].strip()
        item["sku"] = item.get("sku", "").strip()
        item["ean13"] = validate_ean13(item.get("ean13", ""), f"Artigo {index}: ")
        if item.get("supplier_id") and item["supplier_id"] not in item_suppliers:
            not_found("Fornecedor do artigo")
        item["supplier_name"] = item_suppliers.get(item.get("supplier_id"), "")
        product = await p.repo("products").find_one({"id": item["product_id"]}, projection={"id": 1, "type": 1}) if item.get("product_id") else None
        if item.get("product_id") and not product:
            not_found("Produto")
        # Um serviço não chega de um fornecedor: não há receção a confirmar.
        item["service"] = bool(product and product.get("type") == "service")
    previous = progress((old or {}).get("items", []), (old or {}).get("delivery_completed", False))
    by_line = {i["line_id"]: i for i in previous if i.get("line_id")}
    used = set()
    for index, item in enumerate(items):
        prior = by_line.get(item.get("line_id"))
        if prior is None and not item.get("line_id") and index < len(previous):
            candidate = previous[index]
            if all(candidate.get(k) == item.get(k) for k in ("name", "sku", "ean13", "product_id", "supplier_id")):
                prior = candidate
        if item.get("line_id") and not prior:
            raise HTTPException(422, "Artigo desconhecido. Atualize a ficha.")
        if prior and prior.get("line_id") in used:
            raise HTTPException(422, "Artigo repetido na edição.")
        if prior and prior.get("line_id"):
            used.add(prior["line_id"])
        if prior and locked_quantity(prior) and any(prior.get(k) != item.get(k) for k in ("name", "sku", "ean13", "product_id", "supplier_id")):
            raise HTTPException(422, "Não é possível substituir um artigo já recebido.")
        item["line_id"] = (prior or {}).get("line_id") or new_id()
        if item.get("supplier_due") and not valid_date(item["supplier_due"]):
            raise HTTPException(422, "Prazo do fornecedor inválido.")
        item["received_qty"] = item["qty"] if item["service"] else (prior or {}).get("received_qty", 0)
        # A completion date belongs to the quantity that was fully received.
        # Increasing the order reopens its reception; a later confirmation
        # must record the new completion, not reuse the previous date.
        same_completed_quantity = bool(prior and prior["qty"] == item["qty"] == item["received_qty"])
        item["received_at"] = prior.get("received_at") if same_completed_quantity else None
        item["received_on"] = prior.get("received_on") if same_completed_quantity else None
        item["reserved_qty"] = (prior or {}).get("reserved_qty", 0)
        item["returned_qty"] = (prior or {}).get("returned_qty", 0)
        item["supplier_confirmation"] = (prior or {}).get("supplier_confirmation")
        if (prior or {}).get("storage_position") and location_id == (old or {}).get("location_id"):
            item["storage_position"] = prior["storage_position"]
        item["delivered_qty"] = (prior or {}).get("delivered_qty", 0)
        try:
            validate_progress(item["qty"], item["received_qty"], item["delivered_qty"])
            if item["returned_qty"] > item["delivered_qty"] or item["reserved_qty"] > item["received_qty"]-item["delivered_qty"]:
                raise ValueError("Quantidades incompatíveis com reservas ou devoluções registadas.")
        except ValueError as exc:
            raise HTTPException(422, str(exc))
    if any(i.get("line_id") and locked_quantity(i) and i["line_id"] not in used for i in previous):
        raise HTTPException(422, "Não pode remover artigos já recebidos. Corrija primeiro as quantidades na ficha.")
    amount = sum((Decimal(str(i["qty"])) * Decimal(str(i["unit_price"])) for i in items), Decimal(0)) if items else Decimal(str(body.total or 0))
    total = float(amount.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    if total > 10_000_000_000:
        raise HTTPException(422, "O total da encomenda ultrapassa o valor máximo permitido.")
    delivery_required = body.delivery_required if body.delivery_required is not None else (old or {}).get("delivery_required")
    delivery_completed = body.delivery_completed if body.delivery_completed is not None else (old or {}).get("delivery_completed", False)
    delivery_address = body.delivery_address.strip() if delivery_required else ""
    if delivery_required and not delivery_address:
        raise HTTPException(422, "Indique a morada para a entrega ao cliente.")
    try:
        require_recorded_delivery(items, delivery_completed)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if success_status(status) and (old or {}).get("blocked"):
        raise HTTPException(422, "Resolva o bloqueio antes de concluir a encomenda.")
    if success_status(status) and not delivery_completed:
        raise HTTPException(422, "Confirme a entrega ou levantamento antes de escolher este estado.")
    if not delivery_completed and items and all(i["delivered_qty"] == i["qty"] for i in items):
        raise HTTPException(422, "Corrija primeiro as quantidades entregues na ficha da encomenda.")
    if old is None and rules(tenant)["auto_priority"] and body.due_date and body.due_date <= day(tenant.get("timezone", "Europe/Lisbon"), rules(tenant)["risk_days"]) and not delivery_completed and not status["closed"]:
        priority = tenant["priorities"][-1]
    delivered_at = ((old or {}).get("delivered_at") or now_iso()) if delivery_completed else None
    assigned = next((m for m in member_rows if m["user_id"]==assignee_id),None)
    if assigned and assigned.get("role")=="member" and assigned.get("location_ids") and location_id not in assigned["location_ids"]:
        raise HTTPException(422,"O responsável não tem acesso ao estabelecimento selecionado.")
    if p.role == "member" and p.location_ids and location_id not in p.location_ids:
        forbid("Selecione um estabelecimento permitido.")
    if location_id and not location_name(tenant, location_id):
        not_found("Estabelecimento")
    if (old or {}).get("paid_cents", 0) > cents(total):
        raise HTTPException(422, "O valor não pode ser inferior aos pagamentos registados. Registe primeiro o reembolso.")
    customer_contact = (old or {}).get("customer_contact")
    if "customer_contact" in body.model_fields_set:
        customer_contact = body.customer_contact.model_dump() if body.customer_contact else None
        if customer_contact and not any(customer_contact.values()):
            customer_contact = None
    old_slot = old or {}
    start = body.delivery_from if "delivery_from" in body.model_fields_set else old_slot.get("delivery_from")
    end = body.delivery_to if "delivery_to" in body.model_fields_set else old_slot.get("delivery_to")
    if body.due_date != old_slot.get("due_date") and not ({"delivery_from", "delivery_to"} & body.model_fields_set):
        start = end = None
    if start or end:
        import re
        clock = r"(?:[01][0-9]|2[0-3]):[0-5][0-9]"
        if not body.due_date or not re.fullmatch(clock, start or "") or not re.fullmatch(clock, end or ""):
            raise HTTPException(422, "Indique a data e as duas horas da janela.")
        if start >= end:
            raise HTTPException(422, "A hora final tem de ser posterior à hora inicial no mesmo dia.")
    fields = {
        "delivery_from": start or None,
        "delivery_to": end or None,
        "customer_contact": customer_contact,
        "location_id": location_id or None,
        "title": body.title.strip(), "customer_id": customer["id"] if customer else None,
        "supplier_id": supplier["id"] if supplier else None,
        "reference": body.reference.strip() if enabled.get("reference", True) else (old or {}).get("reference", ""),
        "items": items, "total": total, "status_id": status["id"], "is_closed": status["closed"],
        "priority_id": priority["id"], "priority_rank": tenant["priorities"].index(priority),
        "assignee_id": assignee_id, "due_date": body.due_date or None, "due_sort": body.due_date or NO_DUE,
        "notes": body.notes.strip(), "custom": _custom_values(p, body.custom),
        "delivery_required": delivery_required, "delivery_completed": delivery_completed,
        "delivery_address": delivery_address, "delivered_at": delivered_at,
        "commercial_commitment": (body.commercial_commitment if body.commercial_commitment is not None
                                  else bool((old or {}).get("commercial_commitment"))),
    }
    names = {"status": status["name"], "priority": priority["name"], "customer": customer["name"] if customer else "",
             "supplier": supplier["name"] if supplier else "", "assignee": members.get(assignee_id, "")}
    return fields, names


def _search(number: str, fields: dict, names: dict) -> str:
    return fold(number, fields["title"], fields["reference"], names["customer"], names["supplier"],
                contact_name(fields.get("customer_contact")),
                fields["notes"][:300], *[value for item in fields.get("items", [])
                                       for value in (item.get("name"), item.get("sku"), item.get("ean13"), item.get("supplier_name"))])


def _date(value) -> str:
    return "-".join(reversed(value.split("-"))).replace("-", "/") if value else "sem prazo"


async def _changes(p: Principal, old: dict, new: dict, names: dict) -> list:
    """Descreve em texto o que mudou, para o histórico da encomenda."""
    lines = []
    if old["status_id"] != new["status_id"]:
        previous = _by_id(p.tenant["statuses"], old["status_id"])
        lines.append(f"Estado: {previous['name'] if previous else '—'} → {names['status']}")
    if old["priority_id"] != new["priority_id"]:
        previous = _by_id(p.tenant["priorities"], old["priority_id"])
        lines.append(f"Prioridade: {previous['name'] if previous else '—'} → {names['priority']}")
    if old.get("assignee_id") != new["assignee_id"]:
        lines.append(f"Responsável: {names['assignee'] or 'sem responsável'}")
    if bool(old.get("commercial_commitment")) != bool(new.get("commercial_commitment")):
        lines.append("Compromisso comercial " + ("assinalado" if new.get("commercial_commitment") else "retirado"))
    if old.get("due_date") != new["due_date"]:
        lines.append(f"Prazo: {_date(old.get('due_date'))} → {_date(new['due_date'])}")
    if (old.get("delivery_from"), old.get("delivery_to")) != (new.get("delivery_from"), new.get("delivery_to")):
        slot = f'{new["delivery_from"]}–{new["delivery_to"]}' if new.get("delivery_from") and new.get("delivery_to") else "removida"
        lines.append(f"Janela horária: {slot}")
    if old.get("customer_id") != new["customer_id"]:
        lines.append(f"Cliente: {names['customer'] or 'sem cliente'}")
    if old.get("customer_contact") != new.get("customer_contact"):
        lines.append("Dados de contacto do pedido atualizados")
    if old.get("supplier_id") != new["supplier_id"]:
        lines.append(f"Fornecedor: {names['supplier'] or 'sem fornecedor'}")
    if old["title"] != new["title"]:
        lines.append("Título alterado")
    if round(old.get("total") or 0, 2) != new["total"]:
        lines.append(f"Total: {new['total']:.2f} €".replace(".", ","))
    if old.get("notes", "") != new["notes"]:
        lines.append("Observações atualizadas")
    if old.get("items", []) != new["items"]:
        lines.append("Artigos atualizados: quantidades, códigos, designações, fornecedores ou preços")
    if old.get("delivery_required") != new["delivery_required"]:
        lines.append("Modalidade: " + ("entrega ao cliente" if new["delivery_required"] else "levantamento"))
    if old.get("delivery_completed", False) != new["delivery_completed"]:
        lines.append("Entrega/levantamento concluído" if new["delivery_completed"] else "Entrega/levantamento marcado como pendente")
    if old.get("delivery_address", "") != new["delivery_address"]:
        lines.append("Morada de entrega atualizada")
    return lines


async def order_query(p: Principal, q="", status="", priority="", assignee="", team="", customer="", supplier="",
                      period="", due_from="", due_to="", location="") -> dict:
    """Filtros da lista e da exportação. A visibilidade entra sempre na consulta."""
    parts = [p.order_scope()]
    if q.strip():
        parts += order_search_parts(q)
    for field, value in (("status_id", status), ("priority_id", priority), ("customer_id", customer)):
        if value:
            parts.append({field: value})
    if location:
        parts.append({"location_id": None if location == "none" else location})
    if supplier:
        parts.append({"$or": [{"supplier_id": supplier}, {"items.supplier_id": supplier}]})
    if assignee:
        parts.append({"assignee_id": None if assignee == "none" else assignee})
    if team:
        ids = [m["user_id"] for m in await tenant_members(p.tenant_id) if m.get("team_id") == team]
        parts.append({"assignee_id": {"$in": ids}})
    today = day(p.tenant.get("timezone", "Europe/Lisbon"))
    periods = {
        "open": {"is_closed": False}, "closed": {"is_closed": True},
        "blocked": {"is_closed": False, "blocked": True},
        "stale": {"is_closed": False, "updated_at": {"$lt": day(p.tenant.get("timezone", "Europe/Lisbon"), 1-rules(p.tenant)["stale_days"]) }},
        "pending": {"is_closed": False, "delivery_completed": {"$ne": True}},
        "late": {"is_closed": False, "delivery_completed": {"$ne": True}, "due_sort": {"$lt": today}},
        "today": {"is_closed": False, "delivery_completed": {"$ne": True}, "due_date": today},
        "week": {"is_closed": False, "delivery_completed": {"$ne": True}, "due_sort": {"$gte": today, "$lte": day(p.tenant.get("timezone", "Europe/Lisbon"), 6)}},
        "no_due": {"is_closed": False, "delivery_completed": {"$ne": True}, "due_date": None},
        "closed_month": {"is_closed": True, "closed_at": {"$gte": today[:8] + "01"}},
    }
    if period == "cancelled":
        parts.append({"is_closed": True, "$or": [
            {"cancellation.at": {"$exists": True}},
            {"status_id": {"$in": [s["id"] for s in p.tenant["statuses"] if cancellation_status(s)]}}
        ]})
    elif period == "unpaid_open":
        if not p.can("payment:manage"):
            forbid()
        parts.append(outstanding_orders_filter())
    elif period in periods:
        parts.append(periods[period])
    if (due_from and not valid_date(due_from)) or (due_to and not valid_date(due_to)):
        raise HTTPException(422, "Indique datas válidas nos filtros de prazo.")
    if due_from and due_to and due_from > due_to:
        raise HTTPException(422, "A data inicial não pode ser posterior à data final.")
    due = {}
    if valid_date(due_from):
        due["$gte"] = due_from
    if valid_date(due_to):
        due["$lte"] = due_to
    if due:
        parts.append({"due_date": due})
    parts = [part for part in parts if part]
    return {"$and": parts} if parts else {}


@router.get("/orders")
async def list_orders(q: str = Query("", max_length=120), status: str = "", priority: str = "", assignee: str = "",
                      team: str = "", customer: str = "", supplier: str = "", period: str = "", due_from: str = "",
                      due_to: str = "", location: str = "", sort: str = "due", limit: int = Query(30, ge=1, le=200),
                      offset: int = Query(0, ge=0), p: Principal = Depends(require("order:read"))):
    repo = p.repo("orders")
    query = await order_query(p, q, status, priority, assignee, team, customer, supplier, period, due_from, due_to, location)
    rows = await repo.find(query, sort=SORTS.get(sort, SORTS["due"]), skip=offset, limit=limit)
    counts = {}
    for key in ("", "open", "today", "late"):
        counts[key or "all"] = await repo.count(await order_query(p, period=key))
    return {"items": await decorate(p, rows), "total": await repo.count(query), "counts": counts}


@router.post("/orders", status_code=201)
async def create_order(body: OrderIn, p: Principal = Depends(require("order:create"))):
    return await _create_order(body, p)


async def _create_order(body: OrderIn, p: Principal, quote_id: str | None = None):
    key = {"quote_id": quote_id} if quote_id else {"request_id": body.request_id, "created_by": p.user_id} if body.request_id else None
    if key:
        existing = await p.repo("orders").find_one({"$and": [key, p.order_scope()]})
        if existing:
            return (await decorate(p, [existing]))[0]
    fields, names = await order_fields(p, body, None)
    if success_status(_by_id(p.tenant["statuses"], fields["status_id"]) or {}):
        problem = completion_problem({**fields, "is_closed": False})
        if problem:
            raise HTTPException(409, problem)
    from plans import reserve_order_slot, release_order_slot
    reserved_month = await reserve_order_slot(p)
    counter = await db.tenants.find_one_and_update(
        {"id": p.tenant_id}, {"$inc": {"order_seq": 1}}, return_document=ReturnDocument.AFTER,
        projection={"_id": 0, "order_seq": 1, "prefix": 1})
    number = f"{counter['prefix']}-{counter['order_seq']:04d}"
    now = now_iso()
    order = {"id": new_id(), "seq": counter["order_seq"], "number": number, **fields, "created_by": p.user_id,
             "created_at": now, "updated_at": now, "stage_entered_at": now, "closed_at": now if fields["is_closed"] else None,
             "search": _search(number, fields, names)}
    if quote_id:
        order["quote_id"] = quote_id
    if body.request_id:
        order["request_id"] = body.request_id
    try:
        await p.repo("orders").insert(order)
    except DuplicateKeyError:
        await release_order_slot(p.tenant_id,reserved_month)
        existing = await p.repo("orders").find_one({"$and": [key, p.order_scope()]}) if key else None
        if existing:
            return (await decorate(p, [existing]))[0]
        raise HTTPException(409, "Já existe um registo para este pedido.")
    note = body.followup.strip()
    await add_event(p, order["id"], "created", "Encomenda criada" + (f" · {note}" if note else ""))
    await notify(p, {order["assignee_id"]}, "assigned", f"{p.name} atribuiu-lhe a encomenda {number} · {order['title']}", order)
    return (await decorate(p, [order]))[0]


def completion_problem(order: dict) -> str:
    if order.get("is_closed") or order.get("cancellation"):
        return "A encomenda já está fechada."
    if order.get("blocked"):
        return "Resolva o bloqueio antes de concluir a encomenda."
    if not order.get("delivery_completed") or any(
        item.get("received_qty") != item.get("qty") or item.get("delivered_qty") != item.get("qty")
        for item in order.get("items", [])
    ):
        return "Confirme a entrega ou levantamento de todos os artigos antes de concluir."
    payment = payment_summary(order)
    if payment["paid_cents"] != payment["total_cents"]:
        return "Regularize o saldo antes de concluir a encomenda."
    return ""


def completion_statuses(tenant: dict) -> list:
    return [s for s in tenant["statuses"] if success_status(s) and not cancellation_status(s)]


@router.get("/orders/{order_id}")
async def get_order(order_id: str, p: Principal = Depends(require("order:read"))):
    order = await load_order(p, order_id)
    history = await p.repo("order_events").find({"order_id": order_id}, sort=[("at", -1)], limit=300)
    # The canonical cancellation and its audit metadata are written together.
    cancellation = order.get("cancellation")
    if cancellation:
        history.append({"id": "cancel-" + order_id, "kind": "cancelled",
                        "text": "Encomenda cancelada: " + cancellation["reason"],
                        "user_name": cancellation["by"], "at": cancellation["at"],
                        "reason": cancellation["reason"], "origin": "order_cancellation",
                        "changes": {"status_id": {"before": cancellation["previous_status_id"], "after": order["status_id"]}}})
        history.sort(key=lambda event: event["at"], reverse=True)
    files = await p.repo("documents").find({"order_id": order_id}, sort=[("created_at", -1)])
    movements = list(order.get("payment_movements", []))
    returns = list(order.get("return_movements", []))
    decorated = (await decorate(p, [{**order}]))[0]
    from operational import supplier_statistics
    supplier_ids = {i.get("supplier_id") for i in decorated.get("items", []) if i.get("supplier_id")}
    if supplier_ids:
        supplier_history = await p.repo("orders").find({**p.order_scope(), "items.supplier_id": {"$in": list(supplier_ids)}}, limit=1000, sort=[("updated_at", -1)])
        stats = supplier_statistics(supplier_history, supplier_ids, include_distribution=True, time_zone=p.tenant.get("timezone", "Europe/Lisbon"))
        decorated["supplier_performance"] = stats
        if not decorated.get("is_closed"):
            decorated["operational"] = risk(decorated, day(p.tenant.get("timezone", "Europe/Lisbon")), rules(p.tenant), stats)
            decorated["decision"] = decide({**decorated, "payment_movements": movements}, day(p.tenant.get("timezone", "Europe/Lisbon")), rules(p.tenant), status=_by_id(p.tenant["statuses"], order["status_id"]), priorities=p.tenant["priorities"], supplier_stats=stats)
    comparable = await p.repo("orders").find({**p.order_scope(), "delivery_completed": True, **({"location_id": decorated["location_id"]} if decorated.get("location_id") else {})}, limit=150, sort=[("delivered_at", -1)])
    decorated["estimated_delivery"] = estimate(decorated, comparable, day(p.tenant.get("timezone", "Europe/Lisbon")))
    for item in decorated.get("items", []):
        product = await p.repo("products").find_one({"id":item["product_id"]}) if item.get("product_id") else None
        item["anomaly"] = anomaly(item, product, comparable)
    closure = [{"id": s["id"], "name": s["name"]} for s in completion_statuses(p.tenant)] if (
        p.can_edit(order) and not completion_problem(order) and not await order_holds(p, order_id)
    ) else []
    origin = None
    if order.get("quote_id"):
        quotation = await p.repo("quotes").find_one(
            {"$and": [p.order_scope(), {"id": order["quote_id"], "order_id": order_id, "state": "converted"}]},
            projection={"id": 1, "number": 1},
        )
        if quotation:
            origin = {"id": quotation["id"], "number": quotation["number"]}
    return {"order": decorated, "quote_origin": origin, "closure_statuses": closure, "return_movements":returns,
            "payment_movements": movements if p.can("payment:manage") else [],
            "events": [{k: e.get(k) for k in ("id", "kind", "text", "user_name", "at", "origin", "changes", "reason")} for e in history],
            "documents": [_document_view(d) for d in files]}


async def _apply(p: Principal, old: dict, fields: dict, names: dict, note: str = "", *, origin="order_edit"):
    if old.get("cancellation"):
        raise HTTPException(409, "Uma encomenda cancelada mantém-se no arquivo. Pode criar uma nova a partir dela.")
    next_status = _by_id(p.tenant["statuses"], fields["status_id"]) or {}
    previous_status = _by_id(p.tenant["statuses"], old["status_id"]) or {}
    # Every transition into a successful final state has the same guard as
    # "Concluir": status chooser, bulk action and full editor cannot bypass it.
    if success_status(next_status) and not (old.get("is_closed") and success_status(previous_status)):
        problem = completion_problem({**old, **fields, "is_closed":False})
        if problem:
            raise HTTPException(409, problem)
    release_stock = await validate_stock_links(p, old, fields, next_status)
    changes = await _changes(p, old, fields, names)
    update = {**fields, "updated_at": now_iso(), "search": _search(old["number"], fields, names)}
    if old.get("status_id") != fields["status_id"]:
        update["stage_entered_at"] = now_iso()
    if old.get("is_closed") != fields["is_closed"]:
        update["closed_at"] = now_iso() if fields["is_closed"] else None
    result = await p.repo("orders").update_one({"id": old["id"], "updated_at": old.get("updated_at"), **p.edit_scope()}, {"$set": update})
    if not result.matched_count:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a página antes de guardar.")
    await release_cancelled_stock(p, old["id"], release_stock)
    text = " · ".join(changes) or "Ficha atualizada"
    if release_stock:
        text += " · Reservas de stock partilhado libertadas"
    tracked = ("status_id", "priority_id", "assignee_id", "due_date", "location_id",
               "supplier_id", "customer_id", "delivery_completed", "commercial_commitment", "delivery_from", "delivery_to")
    delta = {key: {"before": old.get(key), "after": fields[key]}
             for key in tracked if key in fields and fields[key] != old.get(key)}
    await add_event(p, old["id"], "updated", text + (f" · {note}" if note else ""),
                    changes=delta, reason=note, origin=origin)
    label = f"{old['number']} · {fields['title']}"
    followers = {fields["assignee_id"], old.get("created_by")}
    if old.get("assignee_id") != fields["assignee_id"]:
        await notify(p, {fields["assignee_id"]}, "assigned", f"{p.name} atribuiu-lhe a encomenda {label}", old)
        followers.discard(fields["assignee_id"])
    if old["status_id"] != fields["status_id"]:
        await notify(p, followers, "status", f"{label} passou para «{names['status']}»", old)
    elif note:
        await notify(p, followers, "notes", f"{p.name} deixou uma nota em {label}", old)
    return (await decorate(p, [{**old, **update}]))[0]


@router.put("/orders/{order_id}")
async def update_order(order_id: str, body: OrderIn, p: Principal = Depends(require("order:update"))):
    old = await editable_order(p, order_id)
    if body.expected_updated_at and body.expected_updated_at != old.get("updated_at"):
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a página antes de guardar.")
    fields, names = await order_fields(p, body, old)
    return await _apply(p, old, fields, names, body.followup.strip())


@router.post("/orders/{order_id}/status")
async def change_status(order_id: str, body: StatusChange, p: Principal = Depends(require("order:update"))):
    old = await editable_order(p, order_id)
    status = _by_id(p.tenant["statuses"], body.status_id)
    if not status:
        raise HTTPException(422, "Estado inválido.")
    if body.expected_updated_at and body.expected_updated_at != old.get("updated_at"):
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a página.")
    if cancellation_status(status):
        raise HTTPException(422, "Use a ação Cancelar encomenda para indicar o motivo.")
    if success_status(status) and old.get("blocked"):
        raise HTTPException(422, "Resolva o bloqueio antes de concluir a encomenda.")
    if success_status(status) and not old.get("delivery_completed"):
        raise HTTPException(422, "Confirme a entrega ou levantamento antes de mudar para este estado.")
    return await _apply_status(p, old, status)


async def _apply_status(p: Principal, old: dict, status: dict, *, origin="order_status"):
    keep = ("location_id", "title", "customer_id", "supplier_id", "reference", "items", "total", "priority_id", "priority_rank",
            "assignee_id", "due_date", "due_sort", "notes", "custom", "delivery_required", "delivered_at",
            "delivery_from", "delivery_to", "customer_contact")
    fields = {**{k: old.get(k) for k in keep}, "status_id": status["id"], "is_closed": status["closed"]}
    fields.update(delivery_completed=bool(old.get("delivery_completed")), delivery_address=old.get("delivery_address", ""))
    customers = await _names(p, "customers", [old.get("customer_id")])
    suppliers = await _names(p, "suppliers", [old.get("supplier_id")])
    names = {"status": status["name"], "priority": "", "assignee": "",
             "customer": customers.get(old.get("customer_id"), ""), "supplier": suppliers.get(old.get("supplier_id"), "")}
    return await _apply(p, old, fields, names, origin=origin)


@router.post("/orders/{order_id}/complete")
async def complete_order(order_id: str, body: CompleteOrderIn, p: Principal = Depends(require("order:update"))):
    old = await editable_order(p, order_id)
    if old.get("updated_at") != body.expected_updated_at:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")
    status = _by_id(completion_statuses(p.tenant), body.status_id)
    if not status:
        raise HTTPException(422, "Escolha um estado final de entrega ou levantamento.")
    problem = completion_problem(old)
    if problem:
        raise HTTPException(409, problem)
    # _apply validates stock holds and uses the same atomic version check as status changes.
    return await _apply_status(p, old, status, origin="order_completion")


@router.post("/orders/{order_id}/cancel")
async def cancel_order(order_id: str, body: CancelOrderIn, p: Principal = Depends(require("order:cancel"))):
    order = await editable_order(p, order_id)
    reason = body.reason.strip()
    if not reason:
        raise HTTPException(422, "Indique o motivo do cancelamento.")
    previous = order.get("cancellation")
    if previous:
        if previous["by_id"] == p.user_id and previous["reason"] == reason and previous["from_version"] == body.expected_updated_at:
            return {"ok": True}
        raise HTTPException(409, "A encomenda já foi cancelada.")
    if order.get("is_closed") or order.get("updated_at") != body.expected_updated_at:
        raise HTTPException(409, "Encomenda fechada ou alterada entretanto. Atualize a ficha.")
    status = next((s for s in p.tenant["statuses"] if cancellation_status(s)), None)
    if not status:
        raise HTTPException(409, "Configure um estado final chamado Cancelada ou Cancelado.")
    if order.get("paid_cents", 0):
        raise HTTPException(409, "Há pagamentos registados. Regularize o valor manualmente antes de cancelar.")
    if order.get("delivery_completed") or any(
        locked_quantity(item) or item.get("delivered_qty", 0) or item.get("reserved_qty", 0)
        for item in order.get("items", [])
    ):
        raise HTTPException(409, "Há quantidades recebidas, entregues ou reservadas nesta ficha. Trate a ocorrência antes de cancelar.")
    if await p.repo("recurrences").find_one({"source_id": order_id, "active": True}):
        raise HTTPException(409, "Pause primeiro a rotina ativa associada a esta encomenda.")
    stock = await order_holds(p, order_id)
    now = now_iso()
    cancellation = {"reason": reason, "at": now, "by": p.name, "by_id": p.user_id,
                    "from_version": body.expected_updated_at, "previous_status_id": order["status_id"]}
    result = await p.repo("orders").update_one({
        "id": order_id, "updated_at": body.expected_updated_at, "is_closed": False, **p.edit_scope(),
    }, {"$set": {"status_id": status["id"], "is_closed": True, "closed_at": now, "stage_entered_at": now,
                "updated_at": now, "cancellation": cancellation}})
    if not result.matched_count:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")
    # Only the isolated demo uses shared holds; a stock error rejects its full snapshot.
    await release_cancelled_stock(p, order_id, stock)
    return {"ok": True}


@router.post("/orders/{order_id}/progress")
async def update_progress(order_id: str, body: ProgressIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    if order.get("is_closed") or body.expected_updated_at != order.get("updated_at"):
        raise HTTPException(409, "Encomenda fechada ou alterada entretanto. Atualize a ficha.")
    items = progress(order.get("items", []), order.get("delivery_completed", False))
    if body.index >= len(items):
        not_found("Artigo")
    item = items[body.index]
    if item.get("service"):
        body.received_qty = item["qty"]
    try:
        validate_progress(item["qty"], body.received_qty, body.delivered_qty)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    before = {key: item[key] for key in ("received_qty", "delivered_qty")}
    if body.delivered_qty < item.get("returned_qty", 0):
        raise HTTPException(422, "A quantidade entregue não pode ser inferior às devoluções registadas.")
    # Saving identical accumulated totals is not an operational movement.
    # In particular, do not reset inactivity or invent a missing historical
    # receipt date for an older record simply because the form was opened.
    if before == {"received_qty": body.received_qty, "delivered_qty": body.delivered_qty}:
        return {"ok": True, "changed": False}
    item["received_qty"], item["delivered_qty"] = body.received_qty, body.delivered_qty
    was_complete = before["received_qty"] == item["qty"]
    item["received_at"] = ((item.get("received_at") if was_complete else None) or now_iso()) if body.received_qty == item["qty"] else None
    item["reserved_qty"] = min(item.get("reserved_qty", 0), body.received_qty-body.delivered_qty)
    item["received_on"] = ((item.get("received_on") if was_complete else None) or day(p.tenant.get("timezone", "Europe/Lisbon"))) if body.received_qty == item["qty"] else None
    for line in items:
        line["line_id"] = line.get("line_id") or new_id()
    completed = all(line["delivered_qty"] == line["qty"] for line in items)
    await validate_stock_links(p, order, {**order, "items": items, "delivery_completed": completed})
    if completed and order.get("blocked"):
        raise HTTPException(422, "Resolva o bloqueio antes de concluir a entrega.")
    delivered_at = (order.get("delivered_at") or now_iso()) if completed else None
    result = await p.repo("orders").update_one({"id": order_id, "updated_at": body.expected_updated_at, **p.edit_scope()},
        {"$set": {"items": items, "delivery_completed": completed, "delivered_at": delivered_at, "updated_at": now_iso()}})
    if not result.matched_count:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")
    await add_event(p, order_id, "progress", f"{item['name']}: {body.received_qty:g} recebidas · {body.delivered_qty:g} entregues de {item['qty']:g}",
                    changes={"line_id": item["line_id"], "quantities": {"before": before,
                             "after": {"received_qty": body.received_qty, "delivered_qty": body.delivered_qty}}},
                    origin="order_progress")
    return {"ok": True, "changed": True}


class StoragePositionIn(BaseModel):
    index: int = Field(ge=0, le=99)
    position: str = Field(max_length=100)
    expected_updated_at: str


@router.post("/orders/{order_id}/storage-position")
async def update_storage_position(order_id: str, body: StoragePositionIn, p: Principal = Depends(require("order:update"))):
    order = await editable_order(p, order_id)
    if order.get("is_closed") or order.get("cancellation") or body.expected_updated_at != order.get("updated_at"):
        raise HTTPException(409, "Encomenda fechada ou alterada entretanto. Atualize a ficha.")
    items = list(order.get("items", []))
    if body.index >= len(items):
        not_found("Artigo")
    item = {**items[body.index]}
    position = " ".join(body.position.split())
    before = item.get("storage_position") or ""
    if before == position:
        return {"ok": True}
    lifecycle = progress([item], order.get("delivery_completed", False))[0]
    if position and lifecycle["received_qty"] <= lifecycle["delivered_qty"]:
        raise HTTPException(422, "Só pode localizar artigos recebidos que ainda estejam disponíveis.")
    if position:
        item["storage_position"] = position
    else:
        item.pop("storage_position", None)
    items[body.index] = item
    result = await p.repo("orders").update_one(
        {"id": order_id, "updated_at": body.expected_updated_at, "is_closed": False, **p.edit_scope()},
        {"$set": {"items": items, "updated_at": now_iso()}},
    )
    if not result.matched_count:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")
    await add_event(p, order_id, "storage_position",
                    f"{item['name']}: localização interna " + ("atualizada" if position else "removida"),
                    changes={"storage_position": {"before": before, "after": position}, "line_id": item.get("line_id")},
                    origin="order_storage_position")
    return {"ok": True}


@router.delete("/orders/{order_id}")
async def delete_order(order_id: str, p: Principal = Depends(require("order:delete"))):
    order = await editable_order(p, order_id)
    if await order_holds(p, order_id):
        raise HTTPException(409, "Liberte as reservas de stock antes de eliminar a encomenda.")
    if order.get("cancellation") or order.get("payment_movements") or order.get("quote_id") or order.get("return_movements"):
        raise HTTPException(409, "Esta encomenda tem histórico comercial. Conserve o registo e utilize um estado final.")
    deleted = await p.repo("orders").update_one({"id": order["id"], "updated_at": order.get("updated_at"), "payment_movements.0": {"$exists": False}, "quote_id": {"$exists": False}, "cancellation": {"$exists": False}}, {"$set": {"is_deleted": True, "deleted_at": now_iso(), "deleted_by": p.user_id}})
    if not deleted.matched_count:
        raise HTTPException(409, "A encomenda mudou ou tem histórico comercial. Atualize a ficha.")
    for name in ("order_events", "documents", "notifications"):
        await p.repo(name).remove({"order_id": order["id"]}, p.user_id)
    return {"ok": True}


@router.post("/orders/{order_id}/notes", status_code=201)
async def add_note(order_id: str, body: NoteIn, p: Principal = Depends(require("order:note"))):
    order = await editable_order(p, order_id)
    result = await p.repo("orders").update_one({"id": order_id, "updated_at": order.get("updated_at"), **p.edit_scope()}, {"$set": {"updated_at": now_iso()}})
    if not result.matched_count:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")
    await add_event(p, order_id, "note", body.text.strip())
    await notify(p, {order.get("assignee_id"), order.get("created_by")}, "notes",
                 f"{p.name} deixou uma nota em {order['number']} · {order['title']}", order)
    return {"ok": True}


@router.post("/orders/{order_id}/documents", status_code=201)
async def upload_document(order_id: str, file: UploadFile = File(...),
                          p: Principal = Depends(require("document:write"))):
    order = await editable_order(p, order_id)
    data = await file.read(MAX_DOCUMENT + 1)
    if len(data) > MAX_DOCUMENT:
        raise HTTPException(413, "O ficheiro não pode ter mais de 15 MB.")
    if not data:
        raise HTTPException(422, "O ficheiro está vazio.")
    ext = extension(file.filename or "")
    content_type = MIME_TYPES.get(ext, "application/octet-stream")
    try:
        result = await run_in_threadpool(
            put_object, f"{APP_NAME}/{p.tenant_id}/orders/{order_id}/{new_id()}.{ext}", data, content_type)
    except Exception as exc:
        raise storage_error(exc)
    filename = (file.filename or "documento").replace("\n", " ").strip()[:160] or "documento"
    record = {"id": new_id(), "order_id": order_id, "storage_path": result["path"], "filename": filename,
              "content_type": content_type, "size": len(data), "uploaded_by": p.user_id,
              "uploaded_by_name": p.name, "is_deleted": False, "created_at": now_iso()}
    result_guard = await p.repo("orders").update_one({"id": order_id, "updated_at": order.get("updated_at"), **p.edit_scope()}, {"$set": {"updated_at": now_iso()}})
    if not result_guard.matched_count:
        raise HTTPException(409, "A encomenda foi alterada enquanto o ficheiro era enviado. Tente novamente.")
    await p.repo("documents").insert(record)
    await add_event(p, order_id, "document", f"Documento adicionado: {filename}")
    return _document_view(record)


async def _document(p: Principal, document_id: str) -> tuple[dict, dict]:
    record = await p.repo("documents").find_one({"id": document_id})
    if record is None:
        not_found("Documento")
    return record, await load_order(p, record["order_id"])


@router.get("/documents/{document_id}/download")
async def download_document(document_id: str, p: Principal = Depends(require("order:read"))):
    record, _ = await _document(p, document_id)
    try:
        data, _ = await run_in_threadpool(get_object, record["storage_path"])
    except Exception as exc:
        raise storage_error(exc)
    disposition = f"attachment; filename*=UTF-8''{quote(record['filename'])}"
    return Response(content=data, media_type=record["content_type"], headers={"Content-Disposition": disposition})


@router.delete("/documents/{document_id}")
async def delete_document(document_id: str, p: Principal = Depends(require("document:write"))):
    record, order = await _document(p, document_id)
    if not p.can_edit(order):
        forbid("Só pode alterar as encomendas que lhe estão atribuídas.")
    result = await p.repo("orders").update_one({"id": order["id"], "updated_at": order.get("updated_at"), **p.edit_scope()}, {"$set": {"updated_at": now_iso()}})
    if not result.matched_count:
        raise HTTPException(409, "A encomenda foi alterada entretanto. Atualize a ficha.")
    await p.repo("documents").remove({"id": document_id}, p.user_id)
    await add_event(p, order["id"], "document", f"Documento removido: {record['filename']}")
    return {"ok": True}
