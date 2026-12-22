"""Conta, configuração inicial, definições da empresa e equipa."""

import re
from datetime import datetime, timedelta, timezone
from typing import Literal, Optional

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from decision import PRIORITY_WEIGHTS
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from authz import (DEFAULT_NOTIFY, MEMBER_ACCESS, PERMS, RANK, ROLE_LABELS, ROLES, Principal, _clerk_profile,
                   current_principal, current_user, effective_role, forbid, in_env, not_found, require,
                   tenant_members, env_name, CUSTOM_PERMS, PERMISSION_LABELS, custom_role, user_permissions, user_role_label)
from core import (DEFAULT_BRAND, DEFAULT_PRIORITIES, HEX_COLOR, SECTORS, TONES, db, new_id, now_iso, public_tenant)
from demo import seed_demo
from routes_commercial import platform_admin
from storage import APP_NAME, IMAGE_TYPES, MIME_TYPES, extension, get_object, put_object, storage_error

router = APIRouter(prefix="/api")
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_LOGO = 2 * 1024 * 1024


def _user_view(user: dict) -> dict:
    return {"user_id": user["user_id"], "email": user.get("email", ""), "name": user.get("name", ""),
            "team_id": user.get("team_id"), "custom_role_id":user.get("custom_role_id"), "notify": {**DEFAULT_NOTIFY, **(user.get("notify") or {})}, "platform_admin": platform_admin(user), "location_ids": user.get("location_ids") or []}


def _roles(max_role: str = "admin") -> list:
    return [{"key": r, "label": ROLE_LABELS[r]} for r in ROLES if RANK[r] <= RANK[max_role]]


async def _pending_invites(user: dict) -> list:
    emails = user.get("emails") or []
    if not emails:
        return []
    rows = await db.invites.find({"email": {"$in": emails}, "status": "pending",
                                  "expires_at": {"$gt": now_iso()}, **in_env()}, {"_id": 0}).to_list(20)
    tenants = {t["id"]: t async for t in db.tenants.find(
        {"id": {"$in": [r["tenant_id"] for r in rows]}}, {"_id": 0, "id": 1, "name": 1, "custom_roles": 1})}
    return [{"id": r["id"], "tenant_name": tenants[r["tenant_id"]]["name"], "role": r["role"],
             "role_label": user_role_label(r, tenants[r["tenant_id"]]), "invited_by": r.get("invited_by", "")}
            for r in rows if r["tenant_id"] in tenants and
            (not r.get("custom_role_id") or custom_role(tenants[r["tenant_id"]], r["custom_role_id"]))]


@router.get("/me")
async def me(user: dict = Depends(current_user)):
    tenant = await db.tenants.find_one({"id": user.get("tenant_id")}, {"_id": 0}) if user.get("tenant_id") else None
    if tenant is None:
        return {"user": _user_view(user), "tenant": None, "role": None, "permissions": [],
                "invites": await _pending_invites(user),
                "sectors": [{"key": k, "label": v[0]} for k, v in SECTORS.items()]}
    role = "member" if user.get("custom_role_id") else effective_role(user.get("role"))
    return {"user": _user_view(user), "tenant": public_tenant(tenant), "role": role,
            "role_label": user_role_label(user, tenant), "permissions": sorted(user_permissions(user, tenant)), "invites": []}


class NotifyIn(BaseModel):
    assigned: bool
    status: bool
    notes: bool
    deadlines: bool


class ProfileIn(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=80)
    notify: Optional[NotifyIn] = None


@router.patch("/me")
async def update_me(body: ProfileIn, user: dict = Depends(current_user)):
    changes = {}
    if body.name is not None:
        changes["name"] = body.name.strip()
    if body.notify is not None:
        changes["notify"] = body.notify.model_dump()
    if changes:
        await db.users.update_one({"user_id": user["user_id"]}, {"$set": changes})
    return _user_view({**user, **changes})


class OnboardingIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    sector: str
    primary: Optional[str] = None
    accent: Optional[str] = None
    demo: bool = False


@router.post("/onboarding", status_code=201)
async def onboarding(body: OnboardingIn, user: dict = Depends(current_user)):
    if user.get("tenant_id"):
        raise HTTPException(409, "A sua conta já pertence a uma empresa.")
    if body.sector not in SECTORS:
        raise HTTPException(422, "Setor inválido.")
    for color in (body.primary, body.accent):
        if color and not HEX_COLOR.match(color):
            raise HTTPException(422, "Cor inválida.")
    tenant = {
        "id": new_id(), "name": body.name.strip(), "sector": body.sector, "prefix": "ENC", "order_seq": 0,
        "timezone": "Europe/Lisbon",
        "contact": {"email": "", "phone": "", "address": "", "website": "", "tax_id": ""},
        "brand": {"primary": body.primary or DEFAULT_BRAND["primary"], "accent": body.accent or DEFAULT_BRAND["accent"],
                  "logo_path": None, "logo_type": None, "logo_rev": 0},
        "statuses": [{"id": new_id(), "name": n, "tone": t, "closed": c} for n, t, c in SECTORS[body.sector][1]],
        "priorities": [{"id": new_id(), "name": n, "tone": t} for n, t in DEFAULT_PRIORITIES],
        "custom_fields": [], "fields": {"supplier": True, "items": True, "reference": True, "total": True},
        "member_access": "view_all_edit_own", "has_demo": False,
        "created_by": user["user_id"], "created_at": now_iso(),
    }
    # Só fica administrador quem ainda não tem empresa: a condição evita duas criações em simultâneo.
    claimed = await db.users.update_one({"user_id": user["user_id"], "tenant_id": None},
                                        {"$set": {"tenant_id": tenant["id"], "role": "admin", "team_id": None, "custom_role_id": None, "membership_revision": 0}})
    if claimed.modified_count == 0:
        raise HTTPException(409, "A sua conta já pertence a uma empresa.")
    await db.tenants.insert_one(dict(tenant))
    if body.demo:
        await seed_demo(tenant, user)
        tenant["has_demo"] = True
    return public_tenant(tenant)


@router.post("/invites/{invite_id}/accept")
async def accept_invite(invite_id: str, user: dict = Depends(current_user)):
    if user.get("tenant_id"):
        raise HTTPException(409, "A sua conta já pertence a uma empresa.")
    profile = await run_in_threadpool(_clerk_profile, user["user_id"])
    invite = await db.invites.find_one({"id": invite_id, "status": "pending", "email": {"$in": profile["emails"]},
                                        "expires_at": {"$gt": now_iso()}, **in_env()}, {"_id": 0})
    if not invite:
        not_found("Convite")
    tenant = await db.tenants.find_one({"id": invite["tenant_id"]}, {"_id":0})
    if not tenant or (invite.get("custom_role_id") and not custom_role(tenant, invite["custom_role_id"])):
        raise HTTPException(409, "O cargo do convite já não está disponível. Peça um novo convite.")
    # Claim the invitation first, so a revocation and an acceptance cannot both win.
    claimed = await db.invites.update_one({"id": invite_id, "tenant_id": tenant["id"], "status": "pending",
        "expires_at": {"$gt": now_iso()}}, {"$set": {"status": "accepting"}})
    if not claimed.matched_count:
        raise HTTPException(409, "Este convite já não está disponível.")
    joined = await db.users.update_one({"user_id": user["user_id"], "tenant_id": None}, {"$set": {
        "tenant_id": invite["tenant_id"], "role": "member" if invite.get("custom_role_id") else effective_role(invite["role"]),
        "custom_role_id": invite.get("custom_role_id"), "team_id": invite.get("team_id"),
        "membership_revision": 0, "location_ids": invite.get("location_ids", []), "emails": profile["emails"]}})
    if not joined.matched_count:
        await db.invites.update_one({"id": invite_id, "status":"accepting"}, {"$set":{"status":"pending"}})
        raise HTTPException(409, "A sua conta já pertence a uma empresa.")
    await db.invites.update_one({"id": invite_id, "status":"accepting"}, {"$set": {"status": "accepted", "accepted_at": now_iso()}})
    return {"ok": True}


@router.get("/workspace")
async def workspace(p: Principal = Depends(require("team:read"))):
    return {"members": await tenant_members(p.tenant_id), "teams": await p.repo("teams").find(sort=[("name", 1)])}


class ContactIn(BaseModel):
    email: str = Field("", max_length=120)
    phone: str = Field("", max_length=32)
    address: str = Field("", max_length=200)
    website: str = Field("", max_length=120)
    tax_id: str = Field("", max_length=20)


class BrandIn(BaseModel):
    primary: str = Field(pattern=HEX_COLOR.pattern)
    accent: str = Field(pattern=HEX_COLOR.pattern)


class FieldsIn(BaseModel):
    supplier: bool
    items: bool
    reference: bool
    total: bool


class OperationalRulesIn(BaseModel):
    risk_days: int = Field(2, ge=1, le=14)
    escalation_days: int = Field(3, ge=1, le=30)
    auto_priority: bool = False
    auto_assign: bool = False
    stale_days: int = Field(3, ge=1, le=90)
    sla_days: int = Field(7, ge=1, le=180)
    stage_sla: dict[str, int] = Field(default_factory=dict, max_length=15)
    priority_weights: Optional[dict[str, int]] = Field(None, max_length=8)


class WorkspaceIn(BaseModel):
    operational_rules: Optional[OperationalRulesIn] = None
    name: Optional[str] = Field(None, min_length=2, max_length=80)
    prefix: Optional[str] = Field(None, pattern=r"^[A-Z0-9]{1,6}$")
    contact: Optional[ContactIn] = None
    brand: Optional[BrandIn] = None
    member_access: Optional[Literal["view_all_edit_own", "own_only", "edit_all"]] = None
    fields: Optional[FieldsIn] = None


async def _tenant(p: Principal) -> dict:
    return public_tenant(await db.tenants.find_one({"id": p.tenant_id}, {"_id": 0}))


@router.patch("/workspace")
async def update_workspace(body: WorkspaceIn, p: Principal = Depends(require("settings:manage"))):
    changes = {}
    if body.operational_rules is not None:
        if any(s not in {x["id"] for x in p.tenant["statuses"]} or not 1 <= days <= 180 for s, days in body.operational_rules.stage_sla.items()):
            raise HTTPException(422, "SLA por etapa inválido.")
        changes["operational_rules"] = body.operational_rules.model_dump(exclude={"priority_weights"})
        active_weights = (p.tenant.get("operational_rules") or {}).get("priority_weights") or {}
        weights = body.operational_rules.priority_weights
        if weights is not None:
            if not set(weights) <= PRIORITY_WEIGHTS.keys() or any(not 0 <= value <= 100 for value in weights.values()):
                raise HTTPException(422, "Pesos de prioridade inválidos (0–100).")
            active_weights = weights
        changes["operational_rules"]["priority_weights"] = active_weights
    if body.name is not None:
        changes["name"] = body.name.strip()
    if body.prefix is not None:
        changes["prefix"] = body.prefix
    if body.contact is not None:
        changes["contact"] = {k: v.strip() for k, v in body.contact.model_dump().items()}
    if body.brand is not None:
        changes["brand.primary"] = body.brand.primary.lower()
        changes["brand.accent"] = body.brand.accent.lower()
    if body.member_access is not None:
        changes["member_access"] = body.member_access
    if body.fields is not None:
        changes["fields"] = body.fields.model_dump()
    if changes:
        await db.tenants.update_one({"id": p.tenant_id}, {"$set": changes})
    return await _tenant(p)


class StatusIn(BaseModel):
    id: Optional[str] = None
    name: str = Field(min_length=1, max_length=40)
    tone: str
    closed: bool = False
    requires_delivery: bool = False


class StatusesIn(BaseModel):
    items: list[StatusIn] = Field(min_length=2, max_length=15)


class PriorityIn(BaseModel):
    id: Optional[str] = None
    name: str = Field(min_length=1, max_length=40)
    tone: str


class PrioritiesIn(BaseModel):
    items: list[PriorityIn] = Field(min_length=1, max_length=8)


def _merge(items: list, current: list) -> list:
    """Mantém os identificadores existentes e cria os novos no servidor."""
    known = {c["id"] for c in current}
    names = [i.name.strip().lower() for i in items]
    if len(set(names)) != len(names):
        raise HTTPException(422, "Os nomes não se podem repetir.")
    if any(i.tone not in TONES for i in items):
        raise HTTPException(422, "Cor inválida.")
    return [{**i.model_dump(), "name": i.name.strip(), "id": i.id if i.id in known else new_id()} for i in items]


async def _block_removed(p: Principal, current: list, merged: list, field: str):
    kept = {m["id"] for m in merged}
    for item in current:
        if item["id"] not in kept:
            used = await p.repo("orders").count({field: item["id"]})
            if used:
                raise HTTPException(409, f"«{item['name']}» está em uso em {used} encomenda(s). "
                                         "Altere essas encomendas antes de remover.")


@router.put("/workspace/statuses")
async def set_statuses(body: StatusesIn, p: Principal = Depends(require("settings:manage"))):
    merged = _merge(body.items, p.tenant["statuses"])
    if all(s["closed"] for s in merged) or not any(s["closed"] for s in merged):
        raise HTTPException(422, "Mantenha pelo menos um estado em aberto e um estado final.")
    from operational import success_status
    for status in merged:
        if success_status(status) and await p.repo("orders").count({"status_id": status["id"], "delivery_completed": {"$ne": True}, "is_closed": False}):
            raise HTTPException(409, "Existem encomendas por entregar neste estado. Confirme as entregas antes de o fechar.")
    await _block_removed(p, p.tenant["statuses"], merged, "status_id")
    await db.tenants.update_one({"id": p.tenant_id}, {"$set": {"statuses": merged}})
    for status in merged:
        await p.repo("orders").update_many({"status_id": status["id"], "is_closed": {"$ne": status["closed"]}}, {
            "$set": {"is_closed": status["closed"], "closed_at": now_iso() if status["closed"] else None, "updated_at": now_iso()}})
    return await _tenant(p)


@router.put("/workspace/priorities")
async def set_priorities(body: PrioritiesIn, p: Principal = Depends(require("settings:manage"))):
    merged = _merge(body.items, p.tenant["priorities"])
    await _block_removed(p, p.tenant["priorities"], merged, "priority_id")
    await db.tenants.update_one({"id": p.tenant_id}, {"$set": {"priorities": merged}})
    for rank, priority in enumerate(merged):
        await p.repo("orders").update_many({"priority_id": priority["id"]}, {"$set": {"priority_rank": rank, "updated_at": now_iso()}})
    return await _tenant(p)


class CustomFieldIn(BaseModel):
    id: Optional[str] = None
    label: str = Field(min_length=1, max_length=40)
    type: Literal["text", "number", "date", "select"]
    options: list[str] = Field(default_factory=list, max_length=20)
    required: bool = False


class CustomFieldsIn(BaseModel):
    items: list[CustomFieldIn] = Field(max_length=12)


@router.put("/workspace/custom-fields")
async def set_custom_fields(body: CustomFieldsIn, p: Principal = Depends(require("settings:manage"))):
    known = {f["id"] for f in p.tenant.get("custom_fields", [])}
    fields = []
    for item in body.items:
        options = [o.strip()[:40] for o in item.options if o.strip()]
        if item.type == "select" and not options:
            raise HTTPException(422, f"Indique as opções do campo «{item.label}».")
        fields.append({"id": item.id if item.id in known else new_id(), "label": item.label.strip(),
                       "type": item.type, "options": options if item.type == "select" else [],
                       "required": item.required})
    await db.tenants.update_one({"id": p.tenant_id}, {"$set": {"custom_fields": fields}})
    return await _tenant(p)


@router.post("/workspace/logo")
async def upload_logo(file: UploadFile = File(...), p: Principal = Depends(require("settings:manage"))):
    data = await file.read()
    ext = extension(file.filename or "")
    if ext not in IMAGE_TYPES:
        raise HTTPException(415, "Use uma imagem PNG, JPG, WebP ou GIF.")
    if len(data) > MAX_LOGO:
        raise HTTPException(413, "O logótipo não pode ter mais de 2 MB.")
    try:
        result = await run_in_threadpool(put_object, f"{APP_NAME}/{p.tenant_id}/brand/{new_id()}.{ext}", data,
                                         MIME_TYPES[ext])
    except Exception as exc:
        raise storage_error(exc)
    await db.tenants.update_one({"id": p.tenant_id}, {
        "$set": {"brand.logo_path": result["path"], "brand.logo_type": MIME_TYPES[ext]}, "$inc": {"brand.logo_rev": 1}})
    return await _tenant(p)


@router.get("/workspace/logo")
async def get_logo(p: Principal = Depends(current_principal)):
    brand = p.tenant.get("brand", {})
    if not brand.get("logo_path"):
        not_found("Logótipo")
    try:
        data, _ = await run_in_threadpool(get_object, brand["logo_path"])
    except Exception as exc:
        raise storage_error(exc)
    return Response(content=data, media_type=brand.get("logo_type") or "image/png")


@router.delete("/workspace/logo")
async def delete_logo(p: Principal = Depends(require("settings:manage"))):
    await db.tenants.update_one({"id": p.tenant_id}, {
        "$set": {"brand.logo_path": None, "brand.logo_type": None}, "$inc": {"brand.logo_rev": 1}})
    return await _tenant(p)


@router.delete("/workspace/demo")
async def delete_demo(p: Principal = Depends(require("settings:manage"))):
    from runtime_mode import MODE
    if MODE == "demo":
        raise HTTPException(409, "Para refazer os exemplos nesta demonstração, use Repor exemplos.")
    ids = [o["id"] for o in await p.repo("orders").find({"demo": True}, projection={"id": 1}, limit=5000)]
    for name in ("order_events", "notifications", "documents"):
        await p.repo(name).remove({"order_id": {"$in": ids}}, p.user_id)
    for name in ("orders", "customers", "suppliers", "products"):
        await p.repo(name).remove({"demo": True}, p.user_id)
    await db.tenants.update_one({"id": p.tenant_id}, {"$set": {"has_demo": False}})
    return await _tenant(p)


# Equipa ------------------------------------------------------------------

@router.get("/team")
async def team(p: Principal = Depends(require("team:read"))):
    manage = p.can("team:manage")
    # Match the validity test used during sign-in. Expired invitations remain
    # in the database, but are no longer advertised as actionable pending ones.
    invites = await p.repo("invites").find({"status": "pending", "expires_at": {"$gt": now_iso()}, **in_env()},
                                             sort=[("expires_at", 1), ("id", 1)]) if manage else []
    processing = await p.repo("invites").find({"status": "accepting", **in_env()},
                                               sort=[("created_at", -1)]) if manage else []
    members = await tenant_members(p.tenant_id)
    teams = await p.repo("teams").find(sort=[("name", 1)])
    extra = {}
    if p.can("order:read"):
        from routes_orders import order_query
        extra["unassigned_open_orders"] = await p.repo("orders").count(await order_query(p,period="open",assignee="none"))
        # Match the open-order list's tenant, visibility and status before
        # grouping; counts must not expose another colleague's restricted work.
        grouped = await p.repo("orders").aggregate([
            {"$match": {"$and": [p.order_scope(), {"is_closed": False,
                          "assignee_id": {"$in": [member["user_id"] for member in members]}}]}},
            {"$group": {"_id": "$assignee_id", "count": {"$sum": 1}}},
        ])
        counts = {row["_id"]: row["count"] for row in grouped}
        team_counts = {}
        for member in members:
            member["open_orders"] = counts.get(member["user_id"], 0)
            team_id = member.get("team_id")
            if team_id:
                team_counts[team_id] = team_counts.get(team_id, 0) + member["open_orders"]
        for group in teams:
            group["open_orders"] = team_counts.get(group["id"], 0)
    for row in members:
        row["membership_revision"] = row.get("membership_revision", 0)
        row["role_label"] = user_role_label(row, p.tenant)
        row["role_key"] = row.get("custom_role_id") or row["role"]
        row["protected"] = (row["user_id"] in (p.tenant.get("created_by"),p.user_id)
                            or (row["role"]=="admin" and p.user_id!=p.tenant.get("created_by")))
    for invite in [*invites, *processing]:
        invite["role_label"] = user_role_label(invite, p.tenant)
    custom = p.tenant.get("custom_roles", []) if manage else []
    roles = _roles(p.role) + [{"key": r["id"], "label": r["name"]} for r in custom] if manage else []
    return {"members": members, "teams": teams, "invites": invites, "processing_invites": processing, "roles": roles,
            "custom_roles": custom, "roles_revision": p.tenant.get("roles_revision", 0),
            "permission_options": [{"key": key, "label": PERMISSION_LABELS[key]} for key in sorted(CUSTOM_PERMS)] if manage else [],
            "system_roles": [{"key": r, "name": ROLE_LABELS[r], "permissions": [PERMISSION_LABELS[k] for k in sorted(PERMS[r])]} for r in ROLES] if manage else [], **extra}


def _role_choice(p, key):
    if key in ROLES and RANK[key] <= RANK[p.role]:
        return {"role": key, "custom_role_id": None}
    if custom_role(p.tenant, key):
        return {"role":"member", "custom_role_id":key}
    raise HTTPException(422, "Cargo inválido ou indisponível.")


def _revision_filter(key, revision):
    return {"$or": [{key: 0}, {key: {"$exists": False}}]} if revision == 0 else {key: revision}


class RoleIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    permissions: list[str] = Field(max_length=30)
    expected_revision: int = Field(ge=0)


def _validated_role(p, body, editing=None):
    from operational import normalized
    name = " ".join(body.name.split())
    if not name or not normalized(name):
        raise HTTPException(422, "Indique o nome do cargo.")
    if normalized(name) in {normalized(v) for v in ROLE_LABELS.values()} or normalized(name) in ROLES:
        raise HTTPException(409, "Este nome está reservado aos cargos de sistema.")
    if any(normalized(r["name"]) == normalized(name) and r["id"] != editing for r in p.tenant.get("custom_roles",[])):
        raise HTTPException(409, "Já existe um cargo com esse nome.")
    perms = set(body.permissions)
    if not perms <= CUSTOM_PERMS:
        raise HTTPException(422, "O cargo contém permissões reservadas ou desconhecidas.")
    required = set()
    if any(k.startswith("order:") or k in {"document:write","payment:manage","dashboard:read"} for k in perms):
        required.add("order:read")
    if perms & {"order:note","document:write","payment:manage","order:delete","order:cancel"}:
        required.add("order:update")
    if "order:create" in perms or "order:update" in perms or "order:update" in required:
        required.update({"catalog:read", "team:read"})
    if any(k.startswith("catalog:") or k=="customer:create" for k in perms):
        required.add("catalog:read")
    if not required <= perms:
        raise HTTPException(422, "Inclua também as permissões de consulta necessárias às ações escolhidas.")
    return name, sorted(perms)


async def _save_roles(p, rows, revision, text):
    if p.tenant.get("roles_revision", 0) != revision:
        raise HTTPException(409, "Os cargos foram alterados entretanto. Atualize a página.")
    result = await db.tenants.update_one({"id":p.tenant_id, **_revision_filter("roles_revision",revision)},
        {"$set":{"custom_roles":rows, "roles_revision":revision+1}})
    if not result.matched_count:
        raise HTTPException(409, "Os cargos foram alterados entretanto. Atualize a página.")
    await p.repo("security_events").insert({"id":new_id(),"kind":"role","text":text,"user_name":p.name,"at":now_iso()})


@router.post("/team/roles", status_code=201)
async def create_role(body: RoleIn, p: Principal=Depends(require("team:manage"))):
    name, perms = _validated_role(p, body)
    rows = list(p.tenant.get("custom_roles", []))
    if len(rows) >= 50:
        raise HTTPException(409, "Limite de 50 cargos personalizados.")
    role={"id":new_id(),"name":name,"permissions":perms,"created_at":now_iso(),"updated_at":now_iso()}
    await _save_roles(p, [*rows,role], body.expected_revision, "Cargo criado: "+name)
    return role


@router.patch("/team/roles/{role_id}")
async def update_role(role_id:str, body:RoleIn, p:Principal=Depends(require("team:manage"))):
    role=custom_role(p.tenant,role_id)
    if not role:
        not_found("Cargo personalizado")
    name, perms=_validated_role(p,body,role_id)
    if "order:update" in role.get("permissions",[]) and "order:update" not in perms:
        # Do not use the bounded roster used by the interface. Check every
        # holder of this role, batching the order queries for large teams.
        holders = db.users.find({"tenant_id":p.tenant_id,"custom_role_id":role_id,**in_env()}, {"_id":0,"user_id":1})
        impacted = []
        async for member in holders:
            impacted.append(member["user_id"])
            if len(impacted) >= 500:
                if await p.repo("orders").count({"assignee_id":{"$in":impacted},"is_closed":False}):
                    raise HTTPException(409,"Reatribua as encomendas em aberto dos titulares antes de retirar a permissão de edição.")
                impacted.clear()
        if impacted and await p.repo("orders").count({"assignee_id":{"$in":impacted},"is_closed":False}):
            raise HTTPException(409,"Reatribua as encomendas em aberto dos titulares antes de retirar a permissão de edição.")
    changed={**role,"name":name,"permissions":perms,"updated_at":now_iso()}
    await _save_roles(p,[changed if r["id"]==role_id else r for r in p.tenant.get("custom_roles",[])],
                      body.expected_revision,"Cargo atualizado: "+name)
    return changed


@router.delete("/team/roles/{role_id}")
async def delete_role(role_id:str, expected_revision:int, p:Principal=Depends(require("team:manage"))):
    role=custom_role(p.tenant,role_id)
    if not role:
        not_found("Cargo personalizado")
    people=await db.users.count_documents({"tenant_id":p.tenant_id,"custom_role_id":role_id,**in_env()})
    invites=await p.repo("invites").count({"custom_role_id":role_id,"status":{"$in":["pending","accepting"]},"expires_at":{"$gt":now_iso()}})
    if people or invites:
        raise HTTPException(409, "Reatribua as pessoas e revogue os convites deste cargo antes de o eliminar.")
    await _save_roles(p,[r for r in p.tenant.get("custom_roles",[]) if r["id"]!=role_id],expected_revision,"Cargo eliminado: "+role["name"])
    return {"ok":True}


async def _member(p: Principal, user_id: str) -> dict:
    target = await db.users.find_one({"user_id": user_id, "tenant_id": p.tenant_id, **in_env()}, {"_id": 0})
    if target is None:
        not_found("Utilizador")
    return target


async def _keeps_admin(p: Principal, target: dict):
    if target["user_id"] == p.tenant.get("created_by"):
        raise HTTPException(409,"O administrador fundador é protegido.")
    if effective_role(target.get("role")) != "admin" or target.get("custom_role_id"):
        return
    # The founder's administrator access is protected and only the founder
    # may remove/demote another administrator. This also prevents two admins
    # concurrently removing each other. Legacy tenants without a founder
    # cannot remove administrators through this endpoint.
    founder=p.tenant.get("created_by")
    if target["user_id"] == founder or p.user_id != founder or target["user_id"] == p.user_id:
        raise HTTPException(409, "O administrador fundador é protegido; só ele pode alterar os outros administradores.")


async def _team_exists(p: Principal, team_id: str):
    if team_id and not await p.repo("teams").find_one({"id": team_id}):
        not_found("Equipa")


class MemberIn(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=80)
    expected_revision: Optional[int] = Field(None, ge=0)
    location_ids: Optional[list[str]] = Field(None, max_length=50)
    role: Optional[str] = None
    team_id: Optional[str] = Field(None, max_length=64)  # "" retira a equipa


@router.patch("/team/members/{user_id}")
async def update_member(user_id: str, body: MemberIn, p: Principal = Depends(require("team:manage"))):
    target = await _member(p, user_id)
    changes = {}
    revision=target.get("membership_revision",0)
    if body.expected_revision is not None and body.expected_revision != revision:
        raise HTTPException(409, "A pessoa foi alterada entretanto. Atualize a página.")
    if body.name is not None:
        name=" ".join(body.name.split())
        if not name:
            raise HTTPException(422,"Indique o nome da pessoa.")
        changes["name"]=name
    if body.role is not None and body.role != (target.get("custom_role_id") or effective_role(target.get("role"))):
        if user_id == p.user_id:
            raise HTTPException(409,"Não pode alterar o seu próprio cargo.")
        selection=_role_choice(p,body.role)
        if selection["role"] != "admin":
            await _keeps_admin(p, target)
        if "order:update" not in user_permissions(selection,p.tenant) and await p.repo("orders").count({"assignee_id":user_id,"is_closed":False}):
            raise HTTPException(409,"Reatribua as encomendas em aberto antes de escolher um cargo sem edição.")
        changes.update(selection)
    if body.location_ids is not None:
        if any(i not in {l["id"] for l in p.tenant.get("locations", [])} for i in body.location_ids):
            raise HTTPException(422, "Estabelecimento inválido.")
        changes["location_ids"] = list(dict.fromkeys(body.location_ids))
    # A role-only edit can make saved locations effective for the first time.
    # Validate the resulting member scope even when locations were omitted.
    if "role" in changes or "location_ids" in changes:
        resulting = {**target, **changes}
        restricted = resulting.get("custom_role_id") or effective_role(resulting.get("role")) == "member"
        locations = resulting.get("location_ids") or []
        if restricted and locations and await p.repo("orders").count({"assignee_id":user_id,"is_closed":False,"location_id":{"$nin":locations}}):
            raise HTTPException(409,"Existem encomendas abertas fora dos estabelecimentos selecionados. Reatribua-as primeiro.")
    if body.team_id is not None:
        await _team_exists(p, body.team_id)
        changes["team_id"] = body.team_id or None
    if changes:
        result=await db.users.update_one({"user_id":user_id,"tenant_id":p.tenant_id,**in_env(),**_revision_filter("membership_revision",revision)},
            {"$set":{**changes,"membership_revision":revision+1}})
        if not result.matched_count:
            raise HTTPException(409,"A pessoa foi alterada entretanto. Atualize a página.")
        await p.repo("security_events").insert({"id":new_id(),"kind":"permissions","text":"Pessoa atualizada: "+target.get("name",""),"user_name":p.name,"at":now_iso()})
    return {"ok": True}


@router.delete("/team/members/{user_id}")
async def remove_member(user_id: str, expected_revision: Optional[int]=None, p: Principal = Depends(require("team:manage"))):
    target = await _member(p, user_id)
    if user_id == p.user_id:
        raise HTTPException(409, "Não pode remover a sua própria conta.")
    await _keeps_admin(p, target)
    live_orders=await p.repo("orders").count({"assignee_id":user_id,"is_closed":False})
    active_rules=await p.repo("recurrences").count({"created_by":user_id,"active":True})
    if live_orders or active_rules:
        raise HTTPException(409,f"Reatribua primeiro as {live_orders} encomendas em aberto e suspenda as {active_rules} rotinas desta pessoa.")
    revision=target.get("membership_revision",0)
    if expected_revision is not None and revision!=expected_revision:
        raise HTTPException(409,"A pessoa foi alterada entretanto. Atualize a página.")
    result=await db.users.update_one({"user_id":user_id,"tenant_id":p.tenant_id,**in_env(),**_revision_filter("membership_revision",revision)},
        {"$set":{"tenant_id":None,"role":None,"custom_role_id":None,"team_id":None,"location_ids":[],"membership_revision":revision+1}})
    if not result.matched_count:
        raise HTTPException(409,"A pessoa foi alterada entretanto.")
    await p.repo("notifications").remove({"user_id": user_id}, p.user_id)
    emails=[e for e in (target.get("emails") or [target.get("email")]) if e]
    if emails:
        await p.repo("invites").update_many({"email":{"$in":emails},"status":"pending"},{"$set":{"status":"revoked"}})
    await p.repo("security_events").insert({"id":new_id(),"kind":"permissions","text":"Acesso removido: "+target.get("name",""),"user_name":p.name,"at":now_iso()})
    return {"ok": True}


class InviteIn(BaseModel):
    name: str = Field("", max_length=80)
    email: str = Field(max_length=120)
    role: str
    location_ids: list[str] = Field(default_factory=list,max_length=50)
    team_id: Optional[str] = Field(None, max_length=64)


@router.post("/team/invites", status_code=201)
async def create_invite(body: InviteIn, p: Principal = Depends(require("team:manage"))):
    email = body.email.strip().lower()
    if not EMAIL.match(email):
        raise HTTPException(422, "Indique um email válido.")
    selection=_role_choice(p,body.role)
    if any(i not in {l["id"] for l in p.tenant.get("locations", [])} for i in body.location_ids):
        raise HTTPException(422,"Estabelecimento inválido.")
    await _team_exists(p, body.team_id or "")
    if await db.users.find_one({"tenant_id": p.tenant_id, "emails": email, **in_env()}):
        raise HTTPException(409, "Esta pessoa já faz parte da equipa.")
    await p.repo("invites").update_many({"email":email,"status":"pending","expires_at":{"$lte":now_iso()}},{"$set":{"status":"expired"}})
    if await p.repo("invites").find_one({"email": email, "status": {"$in":["pending","accepting"]}}):
        raise HTTPException(409, "Já existe um convite pendente para este email.")
    invite = {"id": new_id(), "name": " ".join(body.name.split()), "email": email, **selection, "team_id": body.team_id or None,
              "location_ids": list(dict.fromkeys(body.location_ids)),
              "status": "pending", "env":env_name(), "invited_by": p.name, "created_by": p.user_id, "created_at": now_iso(),
              "expires_at": (datetime.now(timezone.utc) + timedelta(days=14)).isoformat()}
    await p.repo("invites").insert(invite)
    await p.repo("security_events").insert({"id":new_id(),"kind":"permissions","text":"Convite criado","user_name":p.name,"at":now_iso()})
    return invite


@router.post("/team/people",status_code=201)
async def create_demo_person(body:InviteIn,p:Principal=Depends(require("team:manage"))):
    from runtime_mode import MODE
    if MODE!="demo":
        raise HTTPException(409,"Crie um convite para uma pessoa entrar com um email verificado.")
    name=" ".join(body.name.split()); email=body.email.strip().lower()
    if not name or not EMAIL.match(email):
        raise HTTPException(422,"Indique o nome e um email fictício válido.")
    if await db.users.find_one({"tenant_id":p.tenant_id,"email":email,**in_env()}):
        raise HTTPException(409,"Já existe uma pessoa com esse email.")
    selection=_role_choice(p,body.role)
    await _team_exists(p,body.team_id or "")
    if any(i not in {l["id"] for l in p.tenant.get("locations",[])} for i in body.location_ids):
        raise HTTPException(422,"Estabelecimento inválido.")
    person={"user_id":new_id(),"tenant_id":p.tenant_id,"name":name,"email":email,"emails":[email],
            **selection,"team_id":body.team_id or None,"location_ids":list(dict.fromkeys(body.location_ids)),
            "env":env_name(),"notify":dict(DEFAULT_NOTIFY),"membership_revision":0,"created_at":now_iso()}
    await db.users.insert_one(dict(person))
    await p.repo("security_events").insert({"id":new_id(),"kind":"permissions","text":"Pessoa fictícia criada: "+name,"user_name":p.name,"at":now_iso()})
    return _user_view(person)


@router.delete("/team/invites/{invite_id}")
async def revoke_invite(invite_id: str, p: Principal = Depends(require("team:manage"))):
    result = await p.repo("invites").update_one({"id": invite_id, "status": "pending"},
                                                {"$set": {"status": "revoked"}})
    if result.matched_count == 0:
        not_found("Convite")
    return {"ok": True}


class TeamIn(BaseModel):
    name: str = Field(min_length=1, max_length=40)


async def _unique_team(p: Principal, name: str, skip: str = ""):
    for existing in await p.repo("teams").find():
        if existing["name"].lower() == name.lower() and existing["id"] != skip:
            raise HTTPException(409, "Já existe uma equipa com esse nome.")


@router.post("/team/teams", status_code=201)
async def create_team(body: TeamIn, p: Principal = Depends(require("team:manage"))):
    name = " ".join(body.name.split())
    if not name:
        raise HTTPException(422,"Indique o nome da equipa.")
    await _unique_team(p, name)
    team_doc = {"id": new_id(), "name": name, "created_at": now_iso()}
    await p.repo("teams").insert(team_doc)
    return team_doc


@router.patch("/team/teams/{team_id}")
async def rename_team(team_id: str, body: TeamIn, p: Principal = Depends(require("team:manage"))):
    name = " ".join(body.name.split())
    if not name:
        raise HTTPException(422,"Indique o nome da equipa.")
    await _unique_team(p, name, team_id)
    result = await p.repo("teams").update_one({"id": team_id}, {"$set": {"name": name}})
    if result.matched_count == 0:
        not_found("Equipa")
    return {"id": team_id, "name": name}


@router.delete("/team/teams/{team_id}")
async def delete_team(team_id: str, p: Principal = Depends(require("team:manage"))):
    if not await p.repo("teams").remove({"id": team_id}, p.user_id):
        not_found("Equipa")
    await db.users.update_many({"tenant_id": p.tenant_id, "team_id": team_id}, {"$set": {"team_id": None}})
    await p.repo("invites").update_many({"team_id": team_id}, {"$set": {"team_id": None}})
    return {"ok": True}
