"""Read-only event API and opt-in outbound webhooks. No personal data in payloads.

Keys only read, unless created to update orders from Cais Carga (cargo.py)."""
import asyncio
import hashlib
import hmac
import ipaddress
import json
import logging
import os
import socket
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
import httpx
from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field
from pymongo import ReturnDocument

from authz import Principal, require, env_name, not_found, forbid
from core import db, new_id, now_iso
from advanced import make_token, token_hash
from routes_advanced import audit, check_module

router=APIRouter(prefix="/api")
def module_enabled(tenant):
    return (tenant.get("module_flags") or {}).get("integration",True)

class ModuleFlags(BaseModel):
    portals: bool=True
    recurrences: bool=True
    imports: bool=True
    integration: bool=True

@router.put("/workspace/modules")
async def update_modules(body:ModuleFlags,p:Principal=Depends(require("settings:manage"))):
    await db.tenants.update_one({"id":p.tenant_id},{"$set":{"module_flags":body.model_dump()}})
    await audit(p,"configuration","Módulos da empresa atualizados")
    return {"ok":True}

class KeyIn(BaseModel):
    name: str=Field(min_length=1,max_length=80)
    days: int=Field(30,ge=1,le=90)
    cargo: bool=False

@router.get("/integration/keys")
async def keys(p:Principal=Depends(require("settings:manage"))):
    rows=await p.repo("integration_keys").find({},projection={"id":1,"name":1,"cargo":1,"expires_at":1,"created_at":1,"renewed":1},limit=50)
    return {"items":rows}

@router.post("/integration/keys",status_code=201)
async def key_create(body:KeyIn,p:Principal=Depends(require("settings:manage"))):
    check_module(p.tenant,"integration")
    if await p.repo("integration_keys").count({"expires_at":{"$gt":now_iso()}})>=10:
        raise HTTPException(409,"Limite de 10 chaves ativas.")
    token,digest=make_token()
    expiry=(datetime.now(timezone.utc)+timedelta(days=body.days)).isoformat()
    key={"id":new_id(),"token_hash":digest,"name":body.name.strip(),"cargo":body.cargo,"expires_at":expiry,"created_at":now_iso(),"env":env_name()}
    await p.repo("integration_keys").insert(key)
    await audit(p,"integration","Chave de integração criada"+(" para atualizar encomendas" if body.cargo else ""))
    return {"token":token,"expires_at":expiry}

@router.post("/integration/keys/{key_id}/renew",status_code=201)
async def key_renew(key_id:str,p:Principal=Depends(require("settings:manage"))):
    """Chave nova com as mesmas permissões. A antiga vale mais uma semana, para haver tempo de a trocar."""
    check_module(p.tenant,"integration")
    old=await p.repo("integration_keys").find_one({"id":key_id})
    if not old: not_found("Chave")
    if old.get("renewed"): raise HTTPException(409,"Esta chave já foi renovada.")
    made=await key_create(KeyIn(name=old["name"],days=90,cargo=bool(old.get("cargo"))),p)
    until=min(old["expires_at"],(datetime.now(timezone.utc)+timedelta(days=7)).isoformat())
    await p.repo("integration_keys").update_one({"id":key_id},{"$set":{"renewed":True,"expires_at":until}})
    return {**made,"cargo":bool(old.get("cargo")),"old_until":until}

@router.delete("/integration/keys/{key_id}")
async def key_revoke(key_id:str,p:Principal=Depends(require("settings:manage"))):
    await p.repo("integration_keys").remove({"id":key_id},p.user_id)
    await audit(p,"integration","Chave de integração revogada")
    return {"ok":True}

def event_view(row):
    return {k:row.get(k) for k in ("id","order_id","kind","at")}

def after_query(at,identifier):
    return {"$or":[{"at":{"$gt":at}},{"at":at,"id":{"$gt":identifier}}]}

@router.get("/integration/events")
async def events(authorization:str|None=Header(None),after:str=Query("",max_length=64),after_id:str=Query("",max_length=64)):
    raw=(authorization or "").removeprefix("Bearer ")
    if not 32<=len(raw)<=100:
        not_found("Acesso")
    key=await db.integration_keys.find_one({"token_hash":token_hash(raw),"env":env_name(),"expires_at":{"$gt":now_iso()},"is_deleted":{"$ne":True}},{"_id":0})
    if not key:
        not_found("Acesso")
    tenant=await db.tenants.find_one({"id":key["tenant_id"]},{"_id":0,"module_flags":1})
    if not tenant or not module_enabled(tenant):
        not_found("Acesso")
    scope={"tenant_id":key["tenant_id"],"is_deleted":{"$ne":True},**after_query(after,after_id)}
    rows=await db.order_events.find(scope,{"_id":0,"id":1,"order_id":1,"kind":1,"at":1}).sort([("at",1),("id",1)]).limit(100).to_list(100)
    tail=rows[-1] if rows else {"at":after,"id":after_id}
    return {"items":[event_view(row) for row in rows],"next_after":tail["at"],"next_after_id":tail["id"]}

def allowed_host(url):
    hosts={x.strip().lower() for x in os.environ.get("CAIS_WEBHOOK_ALLOWED_HOSTS","").split(",") if x.strip()}
    parsed=urlparse(url)
    if parsed.scheme!="https" or parsed.username or parsed.password or parsed.fragment or parsed.port not in (443,None) or not parsed.hostname or parsed.hostname.lower() not in hosts:
        raise ValueError("O destino HTTPS tem de estar na lista de domínios autorizados pelo operador da plataforma.")
    return parsed.hostname

async def validate_destination(url):
    host=allowed_host(url)
    addresses=await asyncio.wait_for(asyncio.to_thread(socket.getaddrinfo,host,443,type=socket.SOCK_STREAM),timeout=4)
    if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
        raise ValueError("O domínio deve resolver exclusivamente para endereços públicos.")
    return host

class WebhookIn(BaseModel):
    url:str=Field(min_length=1,max_length=500)

@router.get("/integration/webhook")
async def webhook_status(p:Principal=Depends(require("settings:manage"))):
    tenant=await db.tenants.find_one({"id":p.tenant_id},{"_id":0,"webhook":1})
    w=(tenant or {}).get("webhook",{})
    return {"configured":bool(w.get("url")),"enabled":bool(w.get("enabled")),"url":w.get("url",""),
        "last_error":w.get("last_error"),"last_success":w.get("last_success")}

@router.put("/integration/webhook")
async def webhook_create(body:WebhookIn,p:Principal=Depends(require("settings:manage"))):
    check_module(p.tenant,"integration")
    try:
        await validate_destination(body.url)
    except (ValueError,OSError,TimeoutError) as exc:
        raise HTTPException(422,str(exc))
    secret,_=make_token()
    config={"url":body.url,"secret":secret,"env":env_name(),"enabled":True,"generation":new_id(),
        "cursor_at":now_iso(),"cursor_id":"","lease_until":"","last_error":None}
    await db.tenants.update_one({"id":p.tenant_id},{"$set":{"webhook":config}})
    await audit(p,"integration","Webhook configurado")
    return {"secret":secret}

@router.delete("/integration/webhook")
async def webhook_disable(p:Principal=Depends(require("settings:manage"))):
    await db.tenants.update_one({"id":p.tenant_id},{"$set":{"webhook.enabled":False,"webhook.generation":new_id()}})
    await audit(p,"integration","Webhook desativado")
    return {"ok":True}

async def run_webhooks():
    async for tenant in db.tenants.find({"webhook.enabled":True,"webhook.env":env_name()},{"_id":0,"id":1,"module_flags":1,"webhook":1}):
        if not module_enabled(tenant):
            continue
        w=tenant["webhook"]
        owner=new_id()
        query={"id":tenant["id"],"webhook.enabled":True,"webhook.generation":w["generation"],"webhook.lease_until":{"$lte":now_iso()}}
        leased=await db.tenants.find_one_and_update(query,{"$set":{"webhook.lease_until":(datetime.now(timezone.utc)+timedelta(seconds=180)).isoformat(),"webhook.lease_owner":owner}},return_document=ReturnDocument.AFTER)
        if not leased:
            continue
        guard={"id":tenant["id"],"webhook.generation":w["generation"],"webhook.lease_owner":owner}
        try:
            rows=await db.order_events.find({"tenant_id":tenant["id"],"is_deleted":{"$ne":True},**after_query(w["cursor_at"],w["cursor_id"])},{"_id":0,"id":1,"order_id":1,"kind":1,"at":1}).sort([("at",1),("id",1)]).limit(15).to_list(15)
            async with httpx.AsyncClient(follow_redirects=False,timeout=5,trust_env=False) as client:
                for row in rows:
                    fresh=await db.tenants.find_one({**guard,"webhook.enabled":True},{"_id":0,"module_flags":1})
                    if not fresh or not module_enabled(fresh):
                        break
                    await validate_destination(w["url"])
                    payload=json.dumps(event_view(row),separators=(",",":"),sort_keys=True).encode()
                    signature=hmac.new(w["secret"].encode(),payload,hashlib.sha256).hexdigest()
                    async with client.stream("POST",w["url"],content=payload,headers={"Content-Type":"application/json","X-Cais-Signature":signature,"Idempotency-Key":row["id"]}) as response:
                        if not 200<=response.status_code<300:
                            raise ValueError(f"Destino respondeu HTTP {response.status_code}")
                    await db.tenants.update_one(guard,{"$set":{"webhook.cursor_at":row["at"],"webhook.cursor_id":row["id"],"webhook.last_success":now_iso(),"webhook.last_error":None}})
        except Exception:
            # Retry from durable cursor; receiver must deduplicate event ID.
            logging.warning("Webhook delivery deferred")
            await db.tenants.update_one(guard,{"$set":{"webhook.last_error":"Entrega pendente. Nova tentativa no próximo ciclo."}})
        finally:
            await db.tenants.update_one(guard,{"$set":{"webhook.lease_until":""}})
