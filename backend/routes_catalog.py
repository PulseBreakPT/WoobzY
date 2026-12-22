"""Clientes, fornecedores e produtos: as três listas partilham as mesmas regras."""

import re

from fastapi import APIRouter, Body, Depends, HTTPException, Query

from authz import Principal, forbid, not_found, require
from core import fold, new_id, now_iso
from contact_search import catalog_query
from contact_attempts import ATTEMPT_FILTER, contact_attempt
from catalog_codes import validate_ean13

router = APIRouter(prefix="/api")

# Campos de texto aceites (com o tamanho máximo). Qualquer outro campo enviado é ignorado.
SPECS = {
    "customers": {"label": "Cliente", "create": "customer:create", "order_field": "customer_id",
                  "text": {"name": 120, "email": 120, "phone": 32, "tax_id": 20, "address": 200, "notes": 1000}},
    "suppliers": {"label": "Fornecedor", "create": "catalog:write", "order_field": "supplier_id",
                  "text": {"name": 120, "contact_person": 80, "email": 120, "phone": 32, "tax_id": 20,
                           "address": 200, "notes": 1000}},
    "products": {"label": "Produto", "create": "catalog:write", "order_field": None,
                 "text": {"name": 120, "sku": 40, "ean13": 13, "unit": 20, "notes": 1000}},
}


@router.get("/customers/{customer_id}/contact-attempts")
async def customer_contact_attempts(customer_id: str, p: Principal = Depends(require("catalog:read"))):
    if not p.can("order:read"):
        forbid()
    if not await p.repo("customers").find_one({"id": customer_id}, projection={"id": 1}):
        not_found("Cliente")
    recent_orders = await p.repo("orders").find(
        {"$and": [p.order_scope(), {"customer_id": customer_id}]},
        sort=[("updated_at", -1), ("id", -1)], limit=101,
        projection={"id": 1, "number": 1},
    )
    visible = {order["id"]: order["number"] for order in recent_orders[:100]}
    if not visible:
        return {"items": [], "limited": False}
    events = await p.repo("order_events").find({
        "order_id": {"$in": list(visible)}, "kind": "note", "text": {"$regex": ATTEMPT_FILTER},
    }, sort=[("at", -1), ("id", -1)], limit=41,
       projection={"id": 1, "order_id": 1, "text": 1, "at": 1, "user_name": 1})
    items = []
    for event in events[:40]:
        channel, result = contact_attempt(event["text"])
        if channel is not None:
            items.append({"id": event["id"], "order_id": event["order_id"], "number": visible[event["order_id"]],
                          "at": event.get("at"), "user_name": event.get("user_name"),
                          "channel": channel, "result": result})
    return {"items": items, "limited": len(recent_orders)>100 or len(events)>40}


def _contact_text(source: dict, key: str, limit: int, label: str) -> str:
    value = source.get(key, "")
    if not isinstance(value, str) or len(value) > limit:
        raise HTTPException(422, f"O campo «{label}» é inválido ou demasiado longo.")
    return value.strip()


def _named_contacts(value) -> list[dict]:
    if not isinstance(value, list) or len(value) > 20:
        raise HTTPException(422, "Pode registar até 20 contactos adicionais.")
    out = []
    for row in value:
        if not isinstance(row, dict):
            raise HTTPException(422, "Contacto inválido.")
        name = _contact_text(row, "name", 120, "Nome do contacto")
        email = _contact_text(row, "email", 120, "Email do contacto")
        phone = _contact_text(row, "phone", 32, "Telemóvel do contacto")
        if not name or not (email or phone):
            raise HTTPException(422, "Indique o nome e pelo menos um meio de contacto em cada linha.")
        if email and not re.fullmatch(r"[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+", email):
            raise HTTPException(422, "Indique um email válido para o contacto adicional.")
        out.append({"name": name, "email": email, "phone": phone})
    return out


async def _clean(p: Principal, kind: str, body: dict) -> dict:
    spec, doc = SPECS[kind], {}
    for key, limit in spec["text"].items():
        value = body.get(key, "")
        if not isinstance(value, str) or len(value) > limit:
            raise HTTPException(422, f"O campo «{key}» é inválido ou demasiado longo.")
        doc[key] = value.strip()
    if kind == "customers":
        for field in ("first_name", "last_name", "company_name"):
            if field in body:
                doc[field] = _contact_text(body, field, 120, field)
        if "is_company" in body:
            if type(body["is_company"]) is not bool:
                raise HTTPException(422, "Indique se o cliente é uma empresa.")
            doc["is_company"] = body["is_company"]
            if doc["is_company"]:
                if not doc.get("company_name"):
                    raise HTTPException(422, "Indique o nome da empresa.")
                doc["name"] = doc["company_name"]
            else:
                doc["company_name"] = ""
                person = " ".join(doc.get(key, "") for key in ("first_name", "last_name")).strip()
                if person:
                    doc["name"] = person
        if len(doc["name"]) > 120:
            raise HTTPException(422, "O nome completo deve ter até 120 caracteres.")
    if kind in ("customers", "suppliers") and "contacts" in body:
        contacts = _named_contacts(body["contacts"])
        if kind == "customers" and contacts and doc.get("is_company") is not True:
            raise HTTPException(422, "Os contactos adicionais estão disponíveis para clientes empresa.")
        doc["contacts"] = contacts
    if not doc["name"]:
        raise HTTPException(422, "Indique o nome.")
    if kind == "products":
        doc["ean13"] = validate_ean13(doc["ean13"])
        try:
            price = round(float(body.get("price") or 0), 2)
        except (TypeError, ValueError):
            raise HTTPException(422, "Indique um preço válido.")
        if not 0 <= price <= 1e9:
            raise HTTPException(422, "Indique um preço válido.")
        supplier_id = body.get("supplier_id") or None
        if supplier_id and not await p.repo("suppliers").find_one({"id": supplier_id}):
            not_found("Fornecedor")
        doc.update(price=price, supplier_id=supplier_id)
    doc["search"] = fold(*(doc[k] for k in spec["text"] if k != "notes"),
                         *(doc.get(key) for key in ("first_name", "last_name", "company_name")),
                         *(value for row in doc.get("contacts", []) for value in row.values()))
    return doc


def _view(doc: dict) -> dict:
    return {k: v for k, v in doc.items() if k not in ("search", "tenant_id", "consent_history")}


def register(kind: str):
    spec = SPECS[kind]

    @router.get(f"/{kind}", name=f"list_{kind}")
    async def list_items(q: str = Query("", max_length=120), limit: int = Query(50, ge=1, le=500),
                         offset: int = Query(0, ge=0), p: Principal = Depends(require("catalog:read"))):
        query = catalog_query(kind, q)
        repo = p.repo(kind)
        rows = await repo.find(query, sort=[("name", 1)], skip=offset, limit=limit)
        return {"items": [_view(r) for r in rows], "total": await repo.count(query)}

    @router.post(f"/{kind}", status_code=201, name=f"create_{kind}")
    async def create_item(body: dict = Body(...), p: Principal = Depends(require(spec["create"]))):
        doc = {"id": new_id(), **await _clean(p, kind, body), "created_by": p.user_id,
               "created_at": now_iso(), "updated_at": now_iso()}
        await p.repo(kind).insert(doc)
        return _view(doc)

    @router.put(f"/{kind}/{{item_id}}", name=f"update_{kind}")
    async def update_item(item_id: str, body: dict = Body(...), p: Principal = Depends(require("catalog:write"))):
        repo = p.repo(kind)
        match = {"id": item_id}
        previous = None
        if kind in ("customers", "suppliers"):
            previous = await repo.find_one(match)
            if not previous:
                not_found(spec["label"])
            version = previous.get("updated_at")
            if "expected_updated_at" in body and body["expected_updated_at"] != version:
                raise HTTPException(409, "Outra alteração foi guardada. Fecha e reabre a ficha para rever a versão mais recente.")
            match["updated_at"] = version
            body = {**previous, **body}
        changes = {**await _clean(p, kind, body), "updated_at": now_iso()}
        result = await repo.update_one(match, {"$set": changes})
        if not result.matched_count:
            if previous is not None:
                raise HTTPException(409, "O registo mudou entretanto. Fecha e reabre a ficha antes de voltar a guardar.")
            not_found(spec["label"])
        return _view({**previous, **changes} if previous is not None else await repo.find_one({"id": item_id}))

    @router.delete(f"/{kind}/{{item_id}}", name=f"delete_{kind}")
    async def delete_item(item_id: str, p: Principal = Depends(require("catalog:delete"))):
        from runtime_mode import MODE
        if MODE == "demo" and kind == "products" and await p.repo("inventory").find_one({"product_id": item_id}):
            raise HTTPException(409, "Este produto tem histórico de stock. Conserve o registo.")
        if not await p.repo(kind).find_one({"id": item_id}):
            not_found(spec["label"])
        if await p.repo("quotes").count({"$or": [{"customer_id": item_id}, {"supplier_id": item_id}, {"items.supplier_id": item_id}, {"items.product_id": item_id}]}):
            raise HTTPException(409, "Existem orçamentos associados. Conserve o registo para preservar o histórico.")
        if spec["order_field"]:
            usage = {"$or": [{"supplier_id": item_id}, {"items.supplier_id": item_id}]} if kind == "suppliers" else {spec["order_field"]: item_id}
            used = await p.repo("orders").count(usage)
            if used:
                raise HTTPException(409, f"Existem {used} encomenda(s) associadas. Altere-as antes de eliminar.")
        if kind == "products" and await p.repo("orders").count({"items.product_id": item_id}):
            raise HTTPException(409, "Este produto está associado a encomendas. Altere-as antes de eliminar.")
        await p.repo(kind).remove({"id": item_id}, p.user_id)
        if kind == "suppliers":
            await p.repo("products").update_many({"supplier_id": item_id}, {"$set": {"supplier_id": None}})
        return {"ok": True}


for _kind in SPECS:
    register(_kind)
