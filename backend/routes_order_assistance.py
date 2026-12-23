"""Sugestões verificáveis para criar encomendas; nenhuma sugestão altera registos."""

import re
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from authz import Principal, require, tenant_members
from catalog_codes import code_query, ensure_eans, validate_ean13
from routes_orders import ItemIn
from core import day
from operational import similar, workload

router = APIRouter(prefix="/api")


class MemberLoad(BaseModel):
    user_id: str
    name: str
    open_count: int
    workload: float = 0


class SimilarOrder(BaseModel):
    id: str
    number: str
    title: str
    status_id: str


class Assistance(BaseModel):
    can_assign: bool
    members: list[MemberLoad]
    duplicates: list[SimilarOrder]


class ItemsValidation(BaseModel):
    items: list[ItemIn] = Field(default_factory=list, max_length=100)


class ProductMatch(BaseModel):
    id: str
    name: str
    sku: str = ""
    ean13: str = ""
    codes: list[str] = Field(default_factory=list)
    questions: list[dict] = Field(default_factory=list)
    supplier_id: str | None = None
    price: float = 0
    vat_rate: int | None = None
    type: str = "product"
    price_tiers: list[dict] = Field(default_factory=list)
    promotions: list[dict] = Field(default_factory=list)


class ProductMatches(BaseModel):
    matches: list[ProductMatch]


@router.post("/order-assistance/validate-items")
async def validate_items(body: ItemsValidation, p: Principal = Depends(require("order:create"))):
    for index, item in enumerate(body.items, 1):
        validate_ean13(item.ean13, f"Artigo {index}: ")
    return {"valid": True}


@router.get("/product-lookup", response_model=ProductMatches)
async def product_lookup(ean13: str = Query("", max_length=13), sku: str = Query("", max_length=40),
                         p: Principal = Depends(require("catalog:read"))):
    conditions = []
    await ensure_eans(p)
    if ean13.strip():
        conditions.append(code_query(validate_ean13(ean13)))
    if sku.strip():
        conditions.append({"sku": {"$regex": "^" + re.escape(sku.strip()) + "$", "$options": "i"}})
    if not conditions:
        return ProductMatches(matches=[])
    rows = await p.repo("products").find({"$and": [*conditions, {"discontinued": {"$ne": True}}]}, projection={"id": 1, "name": 1, "sku": 1,
        "ean13": 1, "codes": 1, "supplier_id": 1, "price": 1, "vat_rate": 1, "type": 1, "price_tiers": 1, "promotions": 1, "questions": 1}, limit=10)
    return ProductMatches(matches=[ProductMatch(**row) for row in rows])


def same_commercial_identity(record, title, reference, customer_id):
    def normalized(value):
        return (value or "").strip().casefold()
    return (normalized(record.get("title")) == normalized(title)
            and normalized(record.get("reference")) == normalized(reference)
            and (record.get("customer_id") or "") == (customer_id or ""))


@router.get("/order-assistance", response_model=Assistance)
async def order_assistance(title: str = Query("", max_length=160), reference: str = Query("", max_length=80),
                           customer_id: str = Query("", max_length=64), exclude_id: str = Query("", max_length=64),
                           p: Principal = Depends(require("order:create"))):
    members = []
    if p.can_assign():
        totals = await p.repo("orders").aggregate([
            {"$match": {"$and": [p.order_scope(), {"is_closed": False}]}},
            {"$group": {"_id": "$assignee_id", "count": {"$sum": 1}}},
        ])
        counts = {row["_id"]: row["count"] for row in totals}
        members = [MemberLoad(user_id=m["user_id"], name=m["name"], open_count=counts.get(m["user_id"], 0))
                   for m in await tenant_members(p.tenant_id) if m.get("can_receive_orders",True)]
        orders = await p.repo("orders").find({**p.order_scope(), "is_closed": False}, limit=10000)
        weights = {}
        for order in orders:
            uid = order.get("assignee_id")
            weights[uid] = weights.get(uid, 0) + workload(order, day(p.tenant.get("timezone", "Europe/Lisbon")))
        for member in members:
            member.workload = weights.get(member.user_id, 0)
        members.sort(key=lambda m: (m.workload, m.open_count, m.name.casefold()))
    matches = [{key: {"$regex": "^" + re.escape(value.strip()) + "$", "$options": "i"}}
               for key, value in (("title", title), ("reference", reference)) if value.strip()]
    existing = None
    if exclude_id and matches:
        existing = await p.repo("orders").find_one({"$and": [p.order_scope(), {"id": exclude_id}]})
    unchanged = existing is not None and p.can_edit(existing) and same_commercial_identity(existing, title, reference, customer_id)
    duplicates = []
    if matches and not unchanged:
        rows = await p.repo("orders").find({"$and": [p.order_scope(), {"customer_id": customer_id or None},
                                                     {"$or": matches}, {"id": {"$ne": exclude_id}}]},
                                             projection={"id": 1, "number": 1, "title": 1, "status_id": 1},
                                             sort=[("created_at", -1)], limit=5)
        candidates = await p.repo("orders").find({"$and": [p.order_scope(), {"customer_id": customer_id or None},
                                                 {"is_closed": False}, {"id": {"$ne": exclude_id}}]},
                                                 projection={"id": 1, "number": 1, "title": 1, "reference": 1, "status_id": 1},
                                                 sort=[("created_at", -1)], limit=300)
        found = {row["id"]: row for row in rows}
        for row in candidates:
            if similar(row.get("title"), title) or similar(row.get("reference"), reference):
                found.setdefault(row["id"], row)
        duplicates = [SimilarOrder(**row) for row in list(found.values())[:5]]
    return Assistance(can_assign=p.can_assign(), members=members, duplicates=duplicates)