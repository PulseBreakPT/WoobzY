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
                   tenant_members)
from core import (DEFAULT_BRAND, DEFAULT_PRIORITIES, HEX_COLOR, SECTORS, TONES, db, new_id, now_iso, public_tenant)
from demo import seed_demo
from routes_commercial import platform_admin
from storage import APP_NAME, IMAGE_TYPES, MIME_TYPES, extension, get_object, put_object, storage_error

router = APIRouter(prefix="/api")
EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
MAX_LOGO = 2 * 1024 * 1024


def _user_view(user: dict) -> dict:
    return {"user_id": user["user_id"], "email": user.get("email", ""), "name": user.get("name", ""),
            "team_id": user.get("team_id"), "notify": {**DEFAULT_NOTIFY, **(user.get("notify") or {})}, "platform_admin": platform_admin(user), "location_ids": user.get("location_ids") or []}


def _roles(max_role: str = "admin") -> list:
    return [{"key": r, "label": ROLE_LABELS[r]} for r in ROLES if RANK[r] <= RANK[max_role]]


async def _pending_invites(user: dict) -> list:
    emails = user.get("emails") or []
    if not emails:
        return []
    rows = await db.invites.find({"email": {"$in": emails}, "status": "pending",
                                  "expires_at": {"$gt": now_iso()}}, {"_id": 0}).to_list(20)
    names = {t["id"]: t["name"] async for t in db.tenants.find(
        {"id": {"$in": [r["tenant_id"] for r in rows]}}, {"_id": 0, "id": 1, "name": 1})}
    return [{"id": r["id"], "tenant_name": names.get(r["tenant_id"], ""), "role": r["role"],
             "role_label": ROLE_LABELS[effective_role(r["role"])], "invited_by": r.get("invited_by", "")}
            for r in rows if r["tenant_id"] in names]


@router.get("/me")
async def me(user: dict = Depends(current_user)):
    tenant = await db.tenants.find_one({"id": user.get("tenant_id")}, {"_id": 0}) if user.get("tenant_id") else None
    if tenant is None:
        return {"user": _user_view(user), "tenant": None, "role": None, "permissions": [],
                "invites": await _pending_invites(user),
                "sectors": [{"key": k, "label": v[0]} for k, v in SECTORS.items()]}
    role = effective_role(user.get("role"))
    return {"user": _user_view(user), "tenant": public_tenant(tenant), "role": role,
            "role_label": ROLE_LABELS[role], "permissions": sorted(PERMS[role]), "invites": []}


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
                                        {"$set": {"tenant_id": tenant["id"], "role": "admin", "team_id": None}})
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
                                        "expires_at": {"$gt": now_iso()}}, {"_id": 0})
    if not invite:
        not_found("Convite")
    await db.users.update_one({"user_id": user["user_id"], "tenant_id": None}, {"$set": {
        "tenant_id": invite["tenant_id"], "role": effective_role(invite["role"]), "team_id": invite.get("team_id"),
        "emails": profile["emails"]}})
    await db.invites.update_one({"id": invite_id}, {"$set": {"status": "accepted", "accepted_at": now_iso()}})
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
    invites = await p.repo("invites").find({"status": "pending"}, sort=[("created_at", -1)]) if manage else []
    members = await tenant_members(p.tenant_id)
    teams = await p.repo("teams").find(sort=[("name", 1)])
    if p.can("order:read"):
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
    return {"members": members, "teams": teams,
            "invites": invites, "roles": _roles(p.role) if manage else []}


async def _member(p: Principal, user_id: str) -> dict:
    target = await db.users.find_one({"user_id": user_id, "tenant_id": p.tenant_id, **in_env()}, {"_id": 0})
    if target is None:
        not_found("Utilizador")
    return target


async def _keeps_admin(p: Principal, target: dict):
    if effective_role(target.get("role")) != "admin":
        return
    admins = await db.users.count_documents({"tenant_id": p.tenant_id, "role": "admin", **in_env()})
    if admins <= 1:
        raise HTTPException(409, "A empresa precisa de pelo menos um administrador.")


async def _team_exists(p: Principal, team_id: str):
    if team_id and not await p.repo("teams").find_one({"id": team_id}):
        not_found("Equipa")


class MemberIn(BaseModel):
    location_ids: Optional[list[str]] = Field(None, max_length=50)
    role: Optional[str] = None
    team_id: Optional[str] = Field(None, max_length=64)  # "" retira a equipa


@router.patch("/team/members/{user_id}")
async def update_member(user_id: str, body: MemberIn, p: Principal = Depends(require("team:manage"))):
    target = await _member(p, user_id)
    changes = {}
    if body.role is not None and body.role != effective_role(target.get("role")):
        if body.role not in ROLES or RANK[body.role] > RANK[p.role]:
            forbid()
        if body.role != "admin":
            await _keeps_admin(p, target)
        changes["role"] = body.role
    if body.location_ids is not None:
        if any(i not in {l["id"] for l in p.tenant.get("locations", [])} for i in body.location_ids):
            raise HTTPException(422, "Estabelecimento inválido.")
        changes["location_ids"] = list(dict.fromkeys(body.location_ids))
    if body.team_id is not None:
        await _team_exists(p, body.team_id)
        changes["team_id"] = body.team_id or None
    if changes:
        await db.users.update_one({"user_id": user_id, "tenant_id": p.tenant_id}, {"$set": changes})
        await p.repo("security_events").insert({"id":new_id(),"kind":"permissions","text":"Permissões de colaborador alteradas","user_name":p.name,"at":now_iso()})
    return {"ok": True}


@router.delete("/team/members/{user_id}")
async def remove_member(user_id: str, p: Principal = Depends(require("team:manage"))):
    target = await _member(p, user_id)
    if user_id == p.user_id:
        raise HTTPException(409, "Não pode remover a sua própria conta.")
    await _keeps_admin(p, target)
    await db.users.update_one({"user_id": user_id, "tenant_id": p.tenant_id},
                              {"$set": {"tenant_id": None, "role": None, "team_id": None, "location_ids": []}})
    await p.repo("orders").update_many({"assignee_id": user_id}, {"$set": {"assignee_id": None, "updated_at": now_iso()}})
    await p.repo("notifications").remove({"user_id": user_id}, p.user_id)
    return {"ok": True}


class InviteIn(BaseModel):
    email: str = Field(max_length=120)
    role: str
    team_id: Optional[str] = Field(None, max_length=64)


@router.post("/team/invites", status_code=201)
async def create_invite(body: InviteIn, p: Principal = Depends(require("team:manage"))):
    email = body.email.strip().lower()
    if not EMAIL.match(email):
        raise HTTPException(422, "Indique um email válido.")
    if body.role not in ROLES or RANK[body.role] > RANK[p.role]:
        forbid()
    await _team_exists(p, body.team_id or "")
    if await db.users.find_one({"tenant_id": p.tenant_id, "emails": email, **in_env()}):
        raise HTTPException(409, "Esta pessoa já faz parte da equipa.")
    if await p.repo("invites").find_one({"email": email, "status": "pending"}):
        raise HTTPException(409, "Já existe um convite pendente para este email.")
    invite = {"id": new_id(), "email": email, "role": body.role, "team_id": body.team_id or None,
              "status": "pending", "invited_by": p.name, "created_by": p.user_id, "created_at": now_iso(),
              "expires_at": (datetime.now(timezone.utc) + timedelta(days=14)).isoformat()}
    await p.repo("invites").insert(invite)
    return invite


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
    name = body.name.strip()
    await _unique_team(p, name)
    team_doc = {"id": new_id(), "name": name, "created_at": now_iso()}
    await p.repo("teams").insert(team_doc)
    return team_doc


@router.patch("/team/teams/{team_id}")
async def rename_team(team_id: str, body: TeamIn, p: Principal = Depends(require("team:manage"))):
    name = body.name.strip()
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
