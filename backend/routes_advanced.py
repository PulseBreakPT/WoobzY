"""Advanced workflows; no implicit external messages, charges or stock assertions."""
import csv
import hashlib
import io
import json
import logging
import zipfile
from datetime import datetime, timedelta, timezone
from typing import Literal
from fastapi import APIRouter, Depends, Header, HTTPException, Query, File, Form, UploadFile, Response
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError
from authz import Principal, require, current_principal, forbid, not_found, env_name, in_env, effective_role, DEFAULT_NOTIFY
from core import db, day, now_iso, new_id, valid_date
from advanced import attention, make_token, token_hash, line_reservation, returned_quantity, read_csv
from operational import rules, progress
from routes_orders import OrderIn, StatusChange, editable_order, load_order, _create_order, add_event, order_fields, change_status, order_query, decorate
from routes_insights import _csv

router = APIRouter(prefix="/api")
MAX_PORTAL_DAYS = 30

async def audit(p,kind,text):
    await p.repo("security_events").insert({"id":new_id(),"kind":kind,"text":text,"user_name":p.name,"at":now_iso()})

def portal_enabled(tenant):
    # Internal workspaces must not enable an external access channel by omission.
    return (tenant.get("module_flags") or {}).get("portals") is True


def check_module(tenant,name):
    enabled = portal_enabled(tenant) if name == "portals" else (tenant.get("module_flags") or {}).get(name, True)
    if not enabled:
        forbid("Este módulo está desativado nas definições da empresa.")


class LinkIn(BaseModel):
    kind: Literal["customer", "supplier"]
    supplier_id: str | None = None
    days: int = Field(7, ge=1, le=MAX_PORTAL_DAYS)


@router.get("/orders/{order_id}/links")
async def links(order_id: str, p: Principal = Depends(require("order:update"))):
    await editable_order(p, order_id)
    return {"items": await p.repo("order_links").find({"order_id":order_id}, projection={"id":1,"kind":1,"supplier_id":1,"expires_at":1,"created_at":1}, limit=100)}


@router.post("/orders/{order_id}/links", status_code=201)
async def link_create(order_id: str, body: LinkIn, p: Principal = Depends(require("order:update"))):
    check_module(p.tenant,"portals")
    order = await editable_order(p, order_id)
    if body.kind == "supplier" and (not body.supplier_id or not any(i.get("supplier_id")==body.supplier_id for i in order.get("items", []))):
        raise HTTPException(422, "Escolha um fornecedor dos artigos desta encomenda.")
    if await p.repo("order_links").count({"order_id":order_id,"expires_at":{"$gt":now_iso()}}) >= 20:
        raise HTTPException(409, "Revogue um acesso existente antes de criar outro.")
    raw, digest = make_token()
    record = {"id":new_id(),"token_hash":digest,"kind":body.kind,"order_id":order_id,
              "supplier_id":body.supplier_id if body.kind=="supplier" else None,"env":env_name(),
              "created_at":now_iso(),"expires_at":(datetime.now(timezone.utc)+timedelta(days=body.days)).isoformat()}
    await p.repo("order_links").insert(record)
    await add_event(p,order_id,"sharing",f"Acesso de {body.kind} criado por {body.days} dias")
    await audit(p,"portal","Acesso externo criado")
    return {"id":record["id"],"token":raw,"expires_at":record["expires_at"]}


@router.delete("/orders/{order_id}/links/{link_id}")
async def link_revoke(order_id: str, link_id: str, p: Principal = Depends(require("order:update"))):
    await editable_order(p, order_id)
    if not await p.repo("order_links").remove({"id":link_id,"order_id":order_id},p.user_id):
        not_found("Acesso")
    await add_event(p,order_id,"sharing","Acesso externo revogado")
    await audit(p,"portal","Acesso externo revogado")
    return {"ok":True}


async def portal_context(authorization):
    raw = (authorization or "").removeprefix("Bearer ")
    if len(raw)<32 or len(raw)>100:
        not_found("Acesso")
    link = await db.order_links.find_one({"token_hash":token_hash(raw),"env":env_name(),
        "expires_at":{"$gt":now_iso()},"is_deleted":{"$ne":True}},{"_id":0})
    if not link:
        not_found("Acesso")
    order = await db.orders.find_one({"tenant_id":link["tenant_id"],"id":link["order_id"],"is_deleted":{"$ne":True}},{"_id":0})
    tenant = await db.tenants.find_one({"id":link["tenant_id"]},{"_id":0,"name":1,"statuses":1,"module_flags":1})
    if not order or not tenant or not portal_enabled(tenant):
        not_found("Acesso")
    return link,order,tenant


@router.get("/public/portal")
async def portal_view(authorization: str | None = Header(None)):
    link,order,tenant = await portal_context(authorization)
    items = progress(order.get("items", []), order.get("delivery_completed",False))
    if link["kind"]=="supplier":
        lines = [{"index":n,"name":i["name"],"sku":i.get("sku",""),"qty":i["qty"],"supplier_due":i.get("supplier_due"),"confirmation":i.get("supplier_confirmation")}
                 for n,i in enumerate(items) if i.get("supplier_id")==link["supplier_id"]]
        if not lines:
            not_found("Acesso")
        return {"company":tenant["name"],"number":order["number"],"kind":"supplier","items":lines,"version":order["updated_at"],"closed":order.get("is_closed",False),"expiry":link["expires_at"]}
    status = next((s["name"] for s in tenant["statuses"] if s["id"]==order["status_id"]),"Em acompanhamento")
    return {"company":tenant["name"],"number":order["number"],"kind":"customer","status":status,"due":order.get("due_date"),
            "complete":order.get("delivery_completed",False),"expiry":link["expires_at"],
            "items":[{"name":i["name"],"qty":i["qty"],"delivered":i["delivered_qty"]} for i in items]}


class ConfirmSupplier(BaseModel):
    index: int = Field(ge=0,le=99)
    availability: Literal["available","partial","unavailable"]
    eta: str | None = None
    version: str


@router.post("/public/portal/confirmation")
async def portal_confirm(body: ConfirmSupplier, authorization: str | None=Header(None)):
    link,order,_ = await portal_context(authorization)
    if link["kind"]!="supplier" or order.get("is_closed"):
        forbid()
    items = order.get("items", [])
    if body.index>=len(items) or items[body.index].get("supplier_id")!=link["supplier_id"]:
        not_found("Artigo")
    if body.eta and not valid_date(body.eta):
        raise HTTPException(422,"Data inválida.")
    confirmation={"availability":body.availability,"eta":body.eta or None,"at":now_iso()}
    stamp=now_iso()
    result=await db.orders.update_one({"id":order["id"],"tenant_id":link["tenant_id"],"updated_at":body.version,"is_deleted":{"$ne":True}},
        {"$set":{f"items.{body.index}.supplier_confirmation":confirmation,"updated_at":stamp}})
    if not result.matched_count:
        raise HTTPException(409,"Atualize a encomenda antes de confirmar.")
    await db.order_events.insert_one({"tenant_id":link["tenant_id"],"id":new_id(),"order_id":order["id"],"kind":"supplier",
        "text":f"Fornecedor confirmou disponibilidade: {items[body.index]['name']}","user_name":"Fornecedor (acesso externo)","at":stamp})
    return {"ok":True}


class LineOperation(BaseModel):
    index: int = Field(ge=0,le=99)
    kind: Literal["reserve","return"]
    qty: float = Field(ge=0,le=1_000_000,allow_inf_nan=False)
    reason: str = Field("",max_length=300)
    version: str


@router.post("/orders/{order_id}/line-operation")
async def line_operation(order_id: str, body: LineOperation, p: Principal=Depends(require("order:update"))):
    order=await editable_order(p,order_id)
    items=progress(order.get("items",[]),order.get("delivery_completed",False))
    if body.index>=len(items):
        not_found("Artigo")
    item=items[body.index]
    update={"items":items,"updated_at":now_iso()}
    extra={}
    try:
        if body.kind=="reserve":
            if order.get("is_closed"):
                raise ValueError("A encomenda está fechada.")
            item["reserved_qty"]=line_reservation(item["qty"],item["received_qty"],item["delivered_qty"],body.qty)
        else:
            if not body.reason.strip():
                raise ValueError("Indique o motivo da devolução.")
            item["returned_qty"]=returned_quantity(item["delivered_qty"],item.get("returned_qty",0),body.qty)
            extra={"$push":{"return_movements":{"id":new_id(),"item":item["name"],"qty":body.qty,"reason":body.reason.strip(),"at":now_iso(),"by":p.name}}}
    except ValueError as exc:
        raise HTTPException(422,str(exc))
    result=await p.repo("orders").update_one({"id":order_id,"updated_at":body.version,**p.edit_scope()},{"$set":update,**extra})
    if not result.matched_count:
        raise HTTPException(409,"A encomenda mudou. Atualize a ficha.")
    await add_event(p,order_id,body.kind,f"{item['name']}: {body.qty:g} · {'Reserva atualizada' if body.kind=='reserve' else 'Devolução registada: '+body.reason.strip()}")
    return {"ok":True}


def template_from(order, tenant):
    return {"title":order["title"],"customer_id":order.get("customer_id"),"location_id":order.get("location_id"),
        "supplier_id":order.get("supplier_id"),"reference":order.get("reference",""),"items":[{k:v for k,v in i.items() if k in ("product_id","supplier_id","name","sku","ean13","qty","unit_price")} for i in order.get("items",[])],
        "total":order.get("total",0),"status_id":next(s["id"] for s in tenant["statuses"] if not s["closed"]),
        "priority_id":order["priority_id"],"assignee_id":order.get("assignee_id"),"delivery_required":order.get("delivery_required",False),
        "delivery_address":order.get("delivery_address",""),"delivery_completed":False,"custom":order.get("custom",{})}


class TemplateIn(BaseModel):
    name: str=Field(min_length=1,max_length=80)

@router.post("/orders/{order_id}/template")
async def save_template(order_id:str,body:TemplateIn,p:Principal=Depends(require("order:create"))):
    order=await load_order(p,order_id)
    if await p.repo("order_templates").count({"created_by":p.user_id})>=100:
        raise HTTPException(409,"Limite de 100 modelos pessoais.")
    data=template_from(order,p.tenant)
    # A generic reusable template does not retain personal customer details.
    data.update(customer_id=None,delivery_address="",delivery_required=False,reference="",assignee_id=None,custom={})
    data["title"] = body.name.strip()
    await p.repo("order_templates").insert({"id":new_id(),"name":body.name.strip(),"created_by":p.user_id,
        "location_id":order.get("location_id"),"template":data,"created_at":now_iso()})
    return {"ok":True}

def template_scope(p):
    scope={"created_by":p.user_id}
    if p.role=="member" and p.location_ids:
        scope["location_id"]={"$in":p.location_ids}
    return scope

@router.get("/order-templates")
async def list_templates(p:Principal=Depends(require("order:create"))):
    return {"items":await p.repo("order_templates").find(template_scope(p),projection={"id":1,"name":1},limit=100,sort=[("name",1)])}

@router.get("/order-templates/{template_id}")
async def get_template(template_id:str,p:Principal=Depends(require("order:create"))):
    row=await p.repo("order_templates").find_one({"id":template_id,**template_scope(p)})
    if not row:
        not_found("Modelo")
    return {"template":row["template"]}

@router.delete("/order-templates/{template_id}")
async def delete_template(template_id:str,p:Principal=Depends(require("order:create"))):
    await p.repo("order_templates").remove({"id":template_id,**template_scope(p)},p.user_id)
    return {"ok":True}


class RecurrenceIn(BaseModel):
    interval_days: int=Field(ge=1,le=365)
    lead_days: int=Field(ge=0,le=365)
    next_on: str


@router.post("/orders/{order_id}/recurrence")
async def recurring_create(order_id: str, body: RecurrenceIn, p: Principal=Depends(require("order:assign"))):
    check_module(p.tenant,"recurrences")
    order=await editable_order(p,order_id)
    if order.get("cancellation"):
        raise HTTPException(409,"Não pode criar uma rotina a partir de uma encomenda cancelada.")
    if not valid_date(body.next_on) or body.next_on < day(p.tenant.get("timezone","Europe/Lisbon")):
        raise HTTPException(422,"Indique uma data inicial futura ou de hoje.")
    if await p.repo("recurrences").count({"active":True})>=100:
        raise HTTPException(409,"Limite de 100 rotinas ativas.")
    record={"id":new_id(),"source_id":order_id,"title":order["title"],"template":template_from(order,p.tenant),
        **body.model_dump(),"active":True,"created_by":p.user_id,"env":env_name(),"created_at":now_iso()}
    await p.repo("recurrences").insert(record)
    await add_event(p,order_id,"recurrence","Modelo recorrente criado")
    return {"id":record["id"]}


@router.get("/recurrences")
async def recurrences(p: Principal=Depends(require("order:assign"))):
    return {"items":await p.repo("recurrences").find({},projection={"id":1,"title":1,"next_on":1,"interval_days":1,"active":1,"last_error":1},limit=200,sort=[("next_on",1)])}


@router.delete("/recurrences/{recurrence_id}")
async def pause_recurrence(recurrence_id: str,p:Principal=Depends(require("order:assign"))):
    await p.repo("recurrences").update_one({"id":recurrence_id},{"$set":{"active":False}})
    return {"ok":True}


async def run_recurrences():
    async for record in db.recurrences.find({"active":True,"is_deleted":{"$ne":True},"env":env_name()},{"_id":0}):
        tenant=await db.tenants.find_one({"id":record["tenant_id"]},{"_id":0})
        if not tenant or not (tenant.get("module_flags") or {}).get("recurrences",True):
            continue
        today=day(tenant.get("timezone","Europe/Lisbon"))
        if record["next_on"]>today:
            continue
        user=await db.users.find_one({"user_id":record["created_by"],"tenant_id":record["tenant_id"],**in_env()},{"_id":0})
        key={"id":record["id"],"tenant_id":record["tenant_id"],"next_on":record["next_on"],"active":True}
        if not user or effective_role(user.get("role")) not in ("admin","manager"):
            await db.recurrences.update_one(key,{"$set":{"active":False,"last_error":"Responsável sem permissão."}})
            continue
        p=Principal(user["user_id"],user.get("email",""),user.get("name",""),effective_role(user.get("role")),user.get("team_id"),{**DEFAULT_NOTIFY,**(user.get("notify") or {})},tenant,user.get("location_ids"))
        try:
            request_id=hashlib.sha256((record["id"]+record["next_on"]).encode()).hexdigest()
            payload={**record["template"],"request_id":request_id,"due_date":day(tenant.get("timezone","Europe/Lisbon"),record["lead_days"])}
            payload["status_id"]=next(s["id"] for s in tenant["statuses"] if not s["closed"])
            await _create_order(OrderIn(**payload),p)
            await db.recurrences.update_one(key,{"$set":{"next_on":day(tenant.get("timezone","Europe/Lisbon"),record["interval_days"]),"last_error":None}})
        except HTTPException as exc:
            await db.recurrences.update_one(key,{"$set":{"active":False,"last_error":str(exc.detail)[:240]}})
        except Exception:
            logging.exception("Recurrence temporarily failed")


class BulkIn(BaseModel):
    orders: list[dict[str,str]]=Field(min_length=1,max_length=50)
    status_id: str


@router.post("/orders/bulk-status")
async def bulk_status(body: BulkIn,p:Principal=Depends(require("order:assign"))):
    result=[]
    for entry in body.orders:
        if not entry.get("id") or not entry.get("version"):
            continue
        try:
            await change_status(entry["id"],StatusChange(status_id=body.status_id,expected_updated_at=entry["version"]),p)
            result.append({"id":entry["id"],"ok":True})
        except HTTPException as exc:
            result.append({"id":entry["id"],"ok":False,"reason":str(exc.detail)})
    return {"results":result}


@router.get("/shift-summary")
async def shift_summary(p:Principal=Depends(require("dashboard:read"))):
    today=day(p.tenant.get("timezone","Europe/Lisbon"))
    repo=p.repo("orders")
    scope={**p.order_scope(),"is_closed":False}
    rows=await repo.find(scope,sort=[("due_sort",1),("priority_rank",-1)],limit=100)
    lines=[f"Passagem de turno · {today}",f"Em aberto: {await repo.count(scope)}",f"Bloqueadas: {await repo.count({**scope,'blocked':True})}"]
    for row in rows:
        flags=attention(row,today,rules(p.tenant))
        if row.get("blocked") or row.get("due_date","") and row["due_date"]<=today or any(f["kind"] in ("sla","stale") for f in flags):
            lines.append(f"{row['number']} · {row['title']} · "+("bloqueada" if row.get("blocked") else flags[0]["reason"] if flags else "prazo próximo"))
    if len(rows)==100:
        lines.append("Apenas as primeiras 100 encomendas em aberto foram analisadas.")
    return {"text":"\n".join(lines)}


async def import_rows(file):
    data=await file.read(2*1024*1024+1)
    if not data or len(data)>2*1024*1024:
        raise HTTPException(422,"Ficheiro vazio ou superior a 2 MB.")
    try:
        if (file.filename or "").lower().endswith(".xlsx"):
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                if sum(i.file_size for i in archive.infolist())>20*1024*1024:
                    raise ValueError("Excel descomprimido demasiado grande.")
            from openpyxl import load_workbook
            book=load_workbook(io.BytesIO(data),read_only=True,data_only=True,keep_links=False)
            try:
                iterator=book.active.iter_rows(values_only=True)
                header=[str(x or "").strip().lower() for x in next(iterator)]
                if "titulo" not in header:
                    raise ValueError("O ficheiro precisa da coluna titulo.")
                rows=[]
                for values in iterator:
                    if not any(v is not None for v in values):
                        continue
                    if len(rows)>=100:
                        raise ValueError("Importe até 100 encomendas de cada vez.")
                    rows.append(dict(zip(header,values)))
            finally:
                book.close()
        else:
            rows=read_csv(data)
        if not rows:
            raise ValueError("Não existem linhas para importar.")
        return rows,hashlib.sha256(data).hexdigest()
    except Exception as exc:
        raise HTTPException(422,"Ficheiro inválido: "+str(exc)[:180])


def row_order(row,p,request_id):
    title=str(row.get("titulo") or "").strip()
    raw=str(row.get("valor") or "0").replace(",",".")
    value=float(raw)
    due=str(row.get("prazo") or "")[:10] or None
    location=str(row.get("estabelecimento") or "").strip()
    location_id=next((l["id"] for l in p.tenant.get("locations",[]) if l["name"].casefold()==location.casefold()),None)
    if location and not location_id:
        raise ValueError("Estabelecimento não encontrado.")
    return OrderIn(title=title,total=value,due_date=due,reference=str(row.get("referencia") or ""),location_id=location_id,
        status_id=next(s["id"] for s in p.tenant["statuses"] if not s["closed"]),priority_id=p.tenant["priorities"][0]["id"],request_id=request_id)


@router.post("/import/orders")
async def import_orders(file:UploadFile=File(...),confirm:bool=Form(False),digest:str=Form(""),batch:str=Form(""),p:Principal=Depends(require("order:assign"))):
    check_module(p.tenant,"imports")
    rows,actual=await import_rows(file)
    if confirm and (digest!=actual or not 16<=len(batch)<=64):
        raise HTTPException(409,"O ficheiro mudou. Reveja a pré-visualização.")
    result=[]
    for index,row in enumerate(rows):
        try:
            body=row_order(row,p,hashlib.sha256((batch+actual+str(index)).encode()).hexdigest())
            if confirm:
                order=await _create_order(body,p)
                result.append({"row":index+2,"title":body.title,"ok":True,"number":order["number"]})
            else:
                await order_fields(p,body,None)
                result.append({"row":index+2,"title":body.title,"ok":True})
        except (ValueError,HTTPException) as exc:
            result.append({"row":index+2,"ok":False,"reason":str(getattr(exc,"detail",exc))[:240]})
    if confirm:
        await audit(p,"import",f"Importação: {sum(1 for row in result if row['ok'])} linhas processadas")
    return {"digest":actual,"results":result}


@router.get("/reports/orders")
async def report_orders(columns:str="number,title,total,status_name",period:str="",location:str="",p:Principal=Depends(require("order:export"))):
    allowed={"number":"Número","title":"Título","customer_name":"Cliente","location_name":"Estabelecimento","status_name":"Estado","due_date":"Prazo","total":"Valor","assignee_name":"Responsável","paid":"Recebido"}
    keys=list(dict.fromkeys(columns.split(",")))
    if not keys or any(k not in allowed for k in keys):
        raise HTTPException(422,"Colunas inválidas.")
    query=await order_query(p,period=period,location=location)
    rows=await decorate(p,await p.repo("orders").find(query,limit=5000,sort=[("created_at",-1)]))
    states={s["id"]:s["name"] for s in p.tenant["statuses"]}
    result=[]
    for row in rows:
        row["status_name"]=states.get(row["status_id"],"")
        row["paid"]=row["payment"]["paid_cents"]/100
        result.append([row.get(k,"") for k in keys])
    response=_csv("relatorio.csv",[allowed[k] for k in keys],result)
    response.headers["X-Cais-Truncated"]="true" if await p.repo("orders").count(query)>len(rows) else "false"
    return response


@router.get("/workspace/audit")
async def audit_events(p:Principal=Depends(require("settings:manage"))):
    order_events=await p.repo("order_events").find({},sort=[("at",-1)],limit=100)
    security=await p.repo("security_events").find({},sort=[("at",-1)],limit=100)
    return {"items":sorted(order_events+security,key=lambda e:e.get("at",""),reverse=True)[:100]}


@router.get("/workspace/backup")
async def backup(p:Principal=Depends(require("settings:manage"))):
    # Logical export, deliberately excludes account tokens and stored file bytes.
    collections=("orders","quotes","customers","suppliers","products","order_events","teams","recurrences","documents","order_templates","security_events")
    from runtime_mode import MODE
    if MODE == "demo":
        collections += ("inventory",)
    result={"format":"cais-logical-backup-v1","created_at":now_iso(),"company":p.tenant["name"],"collections":{},"truncated":[]}
    for name in collections:
        repo=p.repo(name)
        rows=await repo.find({},limit=5000)
        if await repo.count({})>len(rows):
            result["truncated"].append(name)
        result["collections"][name]=[{k:v for k,v in row.items() if k not in ("storage_path","tenant_id","search")} for row in rows]
    await audit(p,"backup","Exportação lógica de dados solicitada")
    return Response(json.dumps(result,ensure_ascii=False,default=str),media_type="application/json",headers={"Content-Disposition":"attachment; filename=cais-export.json"})
