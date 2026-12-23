"""Clientes, fornecedores e produtos: as três listas partilham as mesmas regras."""

import json
import re
import uuid
from typing import Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Query

from pydantic import BaseModel, Field

from authz import Principal, forbid, not_found, require
from core import fold, new_id, now_iso
from fulfil import today
from contact_search import catalog_query
from contact_attempts import ATTEMPT_FILTER, contact_attempt
from catalog_codes import assign_ean, clean_codes, codes_of, ensure_eans, validate_ean13
from catalog_rules import customer_fields, product_fields, supplier_fields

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
        entry = {"name": name, "email": email, "phone": phone}
        # Só nas empresas clientes: quem pode pedir, até quanto e quem autoriza.
        if role := _contact_text(row, "role", 60, "Função do contacto"):
            entry["role"] = role
        if row.get("approves") is True:
            entry["approves"] = True
        if row.get("orders") is False:
            entry["orders"] = False
        if row.get("limit_cents") not in (None, ""):
            if type(row["limit_cents"]) is not int or not 0 <= row["limit_cents"] <= 1_000_000_000_000:
                raise HTTPException(422, "Indique um limite válido para o contacto.")
            entry["limit_cents"] = row["limit_cents"]
        out.append(entry)
    return out


async def _clean(p: Principal, kind: str, body: dict, own_id=None) -> dict:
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
        doc["contacts"] = contacts if kind == "customers" else [{k: c[k] for k in ("name", "email", "phone")} for c in contacts]
    if not doc["name"]:
        raise HTTPException(422, "Indique o nome.")
    if kind == "products":
        service = body.get("type") or "product"
        if service not in ("product", "service"):
            raise HTTPException(422, "Indique se é um produto ou um serviço.")
        doc["type"] = service
        doc["ean13"] = validate_ean13(doc["ean13"])
        if "codes" in body:
            doc["codes"] = clean_codes(body["codes"] or [], doc["ean13"])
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
        await product_fields(p, body, doc, own_id)
    elif kind == "customers":
        customer_fields(body, doc)
        if doc.get("prices"):
            from routes_relations import check_prices
            doc["prices"] = await check_prices(p, doc["prices"])
        if doc.get("price_group") and not any(g["id"] == doc["price_group"] for g in p.tenant.get("price_groups") or []):
            not_found("Grupo de preços")
        if doc.get("referred_by") and (doc["referred_by"] == own_id or not await p.repo("customers").find_one({"id": doc["referred_by"]}, projection={"id": 1})):
            raise HTTPException(422, "Escolha outro cliente em «Recomendado por».")
    else:
        supplier_fields(body, doc)
    doc["search"] = fold(*(doc[k] for k in spec["text"] if k != "notes"),
                         *(doc.get(key) for key in ("first_name", "last_name", "company_name")),
                         doc.get("category"), doc.get("variant"), *(doc.get("codes") or []),
                         *(value for row in doc.get("contacts", []) for value in row.values() if isinstance(value, str)))
    return doc


def typed(query: dict, kind: str, value: str) -> dict:
    """Produtos e serviços partilham o catálogo; os registos antigos, sem tipo, são produtos."""
    if kind != "products" or not value:
        return query
    condition = {"type": "service"} if value == "service" else {"type": {"$ne": "service"}}
    return {"$and": [query, condition]} if query else condition


class BatchIn(BaseModel):
    request_id: str = Field(min_length=16, max_length=64, pattern=r"^[a-zA-Z0-9._-]+$")
    items: list[dict] = Field(min_length=1, max_length=100)
    confirm_duplicates: bool = False


def _digits(value) -> str:
    return re.sub(r"\D", "", str(value or ""))


def _identity(kind: str, doc: dict) -> list[tuple]:
    """O que identifica um registo, já sem diferenças de escrita: (campo, valor)."""
    if kind == "products":
        values = [*(("EAN", code) for code in codes_of(doc)), ("referência", fold(doc.get("sku"))),
                  ("designação", f"{doc.get('type') or 'product'}:{fold(doc['name'])}")]
    else:
        phone = _digits(doc.get("phone"))
        values = [("NIF", re.sub(r"^pt|[\s.-]", "", fold(doc.get("tax_id")))), ("email", fold(doc.get("email"))),
                  ("telefone", phone[-9:] if len(phone) >= 9 else ""), ("nome", fold(doc["name"]))]
    return [(label, value) for label, value in values if value]


def _duplicates(kind: str, docs: list[dict], existing: list[dict], shared=()) -> list[dict]:
    """`shared`: linhas em que a pessoa já escolheu ter o mesmo EAN de outro artigo."""
    seen, found = {}, []
    for row in existing:
        for key in _identity(kind, row):
            seen.setdefault(key, {"name": row["name"], "line": None})
    for index, doc in enumerate(docs):
        keys = _identity(kind, doc)
        match = next((key for key in keys if key in seen and not (key[0] == "EAN" and index in shared)), None)
        if match:
            found.append({"index": index, "field": match[0], **seen[match]})
        for key in keys:
            seen.setdefault(key, {"name": doc["name"], "line": index + 1})
    return found


def _view(doc: dict) -> dict:
    return {k: v for k, v in doc.items() if k not in ("search", "tenant_id", "consent_history", "credit_movements", "points_movements", "price_history")}


def shown(p, kind, doc):
    """O custo é informação de gestão."""
    view = _view(doc)
    if kind == "products" and not p.can("catalog:write"):
        view.pop("cost", None)
        view["sources"] = [{k: v for k, v in s.items() if k != "cost"} for s in view.get("sources") or []]
    return view


async def clash(p, kind, doc, own_id, before=None, share_ean=False):
    """Um registo repetido é avisado, nunca escondido: quem grava decide."""
    fields = {key: 1 for key in ("id", "name", "ean13", "codes", "sku", "type", "tax_id", "email", "phone")}
    existing = await p.repo(kind).find({"id": {"$ne": own_id}, "archived": {"$ne": True}}, projection=fields, limit=20000)
    known = set(_identity(kind, before)) if before else set()
    for row in existing:
        same = next((k for k in _identity(kind, row) if k in _identity(kind, doc) and k not in known and not (share_ean and k[0] == "EAN")), None)
        if same:
            raise HTTPException(409, f"Já existe «{row['name']}» com o mesmo {same[0]}. Confirme se quer guardar mesmo assim.")


async def add_open_orders(p, customers):
    """Quantas encomendas cada cliente tem por fechar, contando só as que esta pessoa pode ver."""
    now, by_id = today(p), {c["id"]: c for c in customers}
    for customer in customers:
        customer["open_orders"] = customer["late_orders"] = 0
    query = {"$and": [p.order_scope(), {"customer_id": {"$in": list(by_id)}, "is_closed": False}]}
    for order in await p.repo("orders").find(query, projection={"customer_id": 1, "due_date": 1, "delivery_completed": 1}, limit=20000):
        customer = by_id[order["customer_id"]]
        customer["open_orders"] += 1
        customer["late_orders"] += bool(order.get("due_date") and order["due_date"] < now and not order.get("delivery_completed"))


def register(kind: str):
    spec = SPECS[kind]

    @router.get(f"/{kind}", name=f"list_{kind}")
    async def list_items(q: str = Query("", max_length=120), limit: int = Query(50, ge=1, le=500),
                         offset: int = Query(0, ge=0), type: Literal["", "product", "service"] = "",
                         archived: bool = False, category: str = Query("", max_length=60),
                         p: Principal = Depends(require("catalog:read"))):
        if kind == "products":
            await ensure_eans(p)
        query = typed(catalog_query(kind, q), kind, type)
        flag = "discontinued" if kind == "products" else "archived"
        query = {"$and": [part for part in (query, {flag: True} if archived else {flag: {"$ne": True}}, {"category": category} if category else None) if part]}
        repo = p.repo(kind)
        rows = await repo.find(query, sort=[("name", 1)], skip=offset, limit=limit)
        items = [shown(p, kind, r) for r in rows]
        if kind == "customers" and p.can("order:read"):
            await add_open_orders(p, items)
        return {"items": items, "total": await repo.count(query)}

    @router.post(f"/{kind}", status_code=201, name=f"create_{kind}")
    async def create_item(body: dict = Body(...), p: Principal = Depends(require(spec["create"]))):
        doc = {"id": new_id(), **await _clean(p, kind, body), "created_by": p.user_id,
               "created_at": now_iso(), "updated_at": now_iso()}
        if kind == "products":
            await assign_ean(p, doc)
        if body.get("check_duplicates") is True:
            await clash(p, kind, doc, doc["id"], share_ean=body.get("share_ean") is True)
        await p.repo(kind).insert(doc)
        return _view(doc)

    @router.post(f"/{kind}/batch", name=f"create_{kind}_batch")
    async def create_batch(body: BatchIn, p: Principal = Depends(require(spec["create"]))):
        """Cria todas as linhas ou nenhuma. Repetir o mesmo pedido não duplica registos."""
        docs = []
        for index, item in enumerate(body.items):
            try:
                doc = await _clean(p, kind, item)
            except HTTPException as error:
                raise HTTPException(error.status_code, f"Linha {index + 1}: {error.detail}") from error
            seed = json.dumps([p.tenant_id, p.user_id, body.request_id, index, doc], sort_keys=True, ensure_ascii=False)
            docs.append({"id": str(uuid.uuid5(uuid.NAMESPACE_OID, seed)), **doc})
            if kind == "products":
                await assign_ean(p, docs[-1])
        ids = [doc["id"] for doc in docs]
        saved = {row["id"] for row in await p.repo(kind).find({"id": {"$in": ids}}, projection={"id": 1}, limit=100)}
        fresh = [doc for doc in docs if doc["id"] not in saved]
        if fresh and not body.confirm_duplicates:
            fields = {key: 1 for key in ("id", "name", "ean13", "codes", "sku", "type", "tax_id", "email", "phone")}
            existing = await p.repo(kind).find({"id": {"$nin": ids}}, projection=fields, limit=20000)
            duplicates = _duplicates(kind, docs, existing, {i for i, item in enumerate(body.items) if item.get("share_ean") is True})
            if duplicates:
                return {"created": 0, "duplicates": duplicates}
        now = now_iso()
        await p.repo(kind).insert_many([{**doc, "created_by": p.user_id, "created_at": now, "updated_at": now} for doc in fresh])
        return {"created": len(docs), "duplicates": []}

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
        if kind == "products":
            # O tipo fica decidido na criação: as encomendas já dependem dele.
            current = await repo.find_one(match)
            if not current:
                not_found(spec["label"])
            if "expected_updated_at" in body and body["expected_updated_at"] != current.get("updated_at"):
                raise HTTPException(409, "Outra alteração foi guardada. Fecha e reabre a ficha para rever a versão mais recente.")
            match["updated_at"] = current.get("updated_at")
            body = {**body, "type": current.get("type", "product"), "ean13": body.get("ean13") or current.get("ean13") or "",
                    "codes": body.get("codes", current.get("codes") or [])}
        changes = {**await _clean(p, kind, body, item_id), "updated_at": now_iso()}
        if kind == "products":
            coded = {**changes, "id": item_id}
            await assign_ean(p, coded)
            changes.update(ean13=coded["ean13"], search=coded["search"])
        if body.get("check_duplicates") is True:
            await clash(p, kind, changes, item_id, previous or current, body.get("share_ean") is True)
        update = {"$set": changes}
        if kind == "products":
            log = [{"at": changes["updated_at"], "by": p.name, "field": key, "before": current.get(key), "after": changes[key]}
                   for key in ("price", "cost") if key in changes and changes[key] != current.get(key)]
            if log:
                update["$push"] = {"price_history": {"$each": log, "$slice": -50}}
        result = await repo.update_one(match, update)
        if not result.matched_count:
            raise HTTPException(409, "O registo mudou entretanto. Fecha e reabre a ficha antes de voltar a guardar.")
        return shown(p, kind, {**previous, **changes} if previous is not None else await repo.find_one({"id": item_id}))

    @router.delete(f"/{kind}/{{item_id}}", name=f"delete_{kind}")
    async def delete_item(item_id: str, p: Principal = Depends(require("catalog:delete"))):
        if kind == "products" and await p.repo("inventory").find_one({"product_id": item_id}):
            raise HTTPException(409, "Este produto tem histórico de stock. Conserve o registo.")
        if not await p.repo(kind).find_one({"id": item_id}):
            not_found(spec["label"])
        if await p.repo("quotes").count({"$or": [{"customer_id": item_id}, {"supplier_id": item_id}, {"items.supplier_id": item_id}, {"items.product_id": item_id}]}):
            raise HTTPException(409, "Existem orçamentos associados. Conserve o registo para preservar o histórico.")
        if kind == "suppliers" and await p.repo("purchases").count({"supplier_id": item_id}) or kind == "products" and await p.repo("purchases").count({"lines.product_id": item_id}):
            raise HTTPException(409, "Existem compras associadas. Arquive o registo para preservar o histórico.")
        if kind == "customers" and (await p.repo("customers").find_one({"id": item_id})).get("credit_cents"):
            raise HTTPException(409, "O cliente ainda tem crédito por usar.")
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
            await p.repo("products").update_many({"sources.supplier_id": item_id}, {"$pull": {"sources": {"supplier_id": item_id}}})
        return {"ok": True}


class CodeIn(BaseModel):
    code: str = Field(min_length=13, max_length=13)


@router.post("/products/{item_id}/codes")
async def add_code(item_id: str, body: CodeIn, p: Principal = Depends(require("catalog:write"))):
    """Junta mais um EAN a um artigo. Outro artigo pode já ter o mesmo código: quem associa decide."""
    repo, code = p.repo("products"), validate_ean13(body.code)
    current = await repo.find_one({"id": item_id})
    if not current:
        not_found("Produto")
    if code in codes_of(current):
        return shown(p, "products", current)
    codes = clean_codes([*(current.get("codes") or []), code], current.get("ean13") or "")
    changes = {"codes": codes, "search": f"{current.get('search') or ''} {code}".strip(), "updated_at": now_iso()}
    result = await repo.update_one({"id": item_id, "updated_at": current.get("updated_at")}, {"$set": changes})
    if not result.matched_count:
        raise HTTPException(409, "O artigo mudou entretanto. Tente associar outra vez.")
    return shown(p, "products", {**current, **changes})


for _kind in SPECS:
    register(_kind)
