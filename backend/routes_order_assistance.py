"""Sugestões verificáveis para criar encomendas; nenhuma sugestão altera registos."""

import re
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field
from authz import Principal, require, tenant_members
from catalog_codes import validate_ean13
from routes_orders import ItemIn

router = APIRouter(prefix="/api")


class MemberLoad(BaseModel):
    user_id: str
    name: str
    open_count: int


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
    supplier_id: str | None = None
    price: float = 0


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
    if ean13.strip():
        conditions.append({"ean13": validate_ean13(ean13)})
    if sku.strip():
        conditions.append({"sku": {"$regex": "^" + re.escape(sku.strip()) + "$", "$options": "i"}})
    if not conditions:
        return ProductMatches(matches=[])
    rows = await p.repo("products").find({"$and": conditions}, projection={"id": 1, "name": 1, "sku": 1,
        "ean13": 1, "supplier_id": 1, "price": 1}, limit=10)
    return ProductMatches(matches=[ProductMatch(**row) for row in rows])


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
                   for m in await tenant_members(p.tenant_id)]
        members.sort(key=lambda m: (m.open_count, m.name.casefold()))
    matches = [{key: {"$regex": "^" + re.escape(value.strip()) + "$", "$options": "i"}}
               for key, value in (("title", title), ("reference", reference)) if value.strip()]
    duplicates = []
    if matches:
        rows = await p.repo("orders").find({"$and": [p.order_scope(), {"customer_id": customer_id or None},
                                                     {"$or": matches}, {"id": {"$ne": exclude_id}}]},
                                             projection={"id": 1, "number": 1, "title": 1, "status_id": 1},
                                             sort=[("created_at", -1)], limit=5)
        duplicates = [SimilarOrder(**row) for row in rows]
    return Assistance(can_assign=p.can_assign(), members=members, duplicates=duplicates)