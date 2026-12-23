"""Optional manual SaaS entitlements. No payment processing or automatic billing."""
from fastapi import APIRouter,Depends,HTTPException
from pydantic import BaseModel,Field
from typing import Literal
from authz import current_user,in_env,forbid,not_found
from core import db, day, valid_date
from uow import session_args
from routes_commercial import platform_admin

router=APIRouter(prefix="/api")
class PlanIn(BaseModel):
    plan:Literal["unlimited","trial","starter","pro"]
    monthly_limit:int=Field(0,ge=0,le=1000000)
    trial_until:str|None=None

@router.get("/platform/plans")
async def plans(user:dict=Depends(current_user)):
    if not platform_admin(user):
        forbid()
    ids=await db.users.distinct("tenant_id",{"tenant_id":{"$ne":None},**in_env()})
    return {"items":await db.tenants.find({"id":{"$in":ids}},{"_id":0,"id":1,"name":1,"plan":1}).sort("name",1).limit(200).to_list(200)}

@router.put("/platform/plans/{tenant_id}")
async def set_plan(tenant_id:str,body:PlanIn,user:dict=Depends(current_user)):
    if not platform_admin(user):
        forbid()
    if not await db.users.find_one({"tenant_id":tenant_id,**in_env()}):
        not_found("Empresa")
    if body.plan=="trial" and (not body.trial_until or not valid_date(body.trial_until)):
        raise HTTPException(422,"Indique o fim do período experimental.")
    await db.tenants.update_one({"id":tenant_id},{"$set":{"plan":body.model_dump()},"$unset":{"usage.month":""}})
    return {"ok":True}

async def reserve_order_slot(p):
    # Re-read entitlement at creation; existing companies are unlimited unless explicitly configured.
    tenant=await db.tenants.find_one({"id":p.tenant_id},{"_id":0,"plan":1,"usage":1,"timezone":1},**session_args())
    plan=tenant.get("plan") or {}
    today=day(tenant.get("timezone","Europe/Lisbon"))
    if plan.get("plan")=="trial" and plan.get("trial_until","")<today:
        raise HTTPException(403,"Período experimental terminado. Os registos existentes continuam acessíveis.")
    limit=plan.get("monthly_limit") or 0
    if not limit:
        return None
    month=today[:7]
    if (tenant.get("usage") or {}).get("month")!=month:
        count=await db.orders.count_documents({"tenant_id":p.tenant_id,"created_at":{"$gte":month+"-01"}},**session_args())
        await db.tenants.update_one({"id":p.tenant_id,"usage.month":{"$ne":month}},{"$set":{"usage":{"month":month,"orders":count}}},**session_args())
    result=await db.tenants.update_one({"id":p.tenant_id,"usage.month":month,"usage.orders":{"$lt":limit}},{"$inc":{"usage.orders":1}},**session_args())
    if not result.matched_count:
        raise HTTPException(403,"Limite mensal de criação de encomendas atingido.")
    return month

async def release_order_slot(tenant_id,month):
    if month:
        await db.tenants.update_one({"id":tenant_id,"usage.month":month,"usage.orders":{"$gt":0}},{"$inc":{"usage.orders":-1}},**session_args())
