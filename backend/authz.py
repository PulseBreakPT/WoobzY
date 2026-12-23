"""Quem pode fazer o quê. Todas as rotas passam por `require(...)` e todos os dados
da empresa são lidos através de `Principal.repo(...)`, que impõe o `tenant_id`."""

import os
from dataclasses import dataclass

import requests
from fastapi import Depends, HTTPException, Request
from pymongo.errors import DuplicateKeyError
from starlette.concurrency import run_in_threadpool

from clerk_auth import require_user
from core import db, now_iso
from uow import session_args

# Da função mais alta para a mais baixa; `admin` existe sempre.
ROLES = ["admin", "manager", "member"]
ROLE_LABELS = {"admin": "Administrador", "manager": "Gestor", "member": "Colaborador"}
DEFAULT_ROLE = "member"
RANK = {r: len(ROLES) - i for i, r in enumerate(ROLES)}
MEMBER_ACCESS = ["view_all_edit_own", "own_only", "edit_all"]
DEFAULT_NOTIFY = {"assigned": True, "status": True, "notes": True, "deadlines": True}

_MEMBER = {"order:read", "order:create", "order:update", "order:note", "document:write",
           "catalog:read", "customer:create", "team:read", "dashboard:read"}
_MANAGER = _MEMBER | {"order:delete", "order:assign", "order:export", "catalog:write", "catalog:delete",
                      "catalog:export", "payment:manage", "order:cancel"}
_ADMIN = _MANAGER | {"team:manage", "settings:manage"}
PERMS = {"admin": _ADMIN, "manager": _MANAGER, "member": _MEMBER}

# Custom jobs retain the collaborator's location and ownership restrictions.
# Company administration, bulk assignment/import/recurrences and administrator
# creation remain protected built-in responsibilities.
CUSTOM_PERMS = _MANAGER - {"order:assign"}
PERMISSION_LABELS = {
    "order:read":"Consultar encomendas e orçamentos", "order:create":"Criar encomendas e orçamentos",
    "order:update":"Editar encomendas e registar receções/entregas", "order:note":"Registar observações",
    "document:write":"Gerir anexos", "catalog:read":"Consultar clientes, fornecedores e produtos",
    "customer:create":"Criar clientes", "team:read":"Consultar equipa", "dashboard:read":"Consultar painel",
    "order:delete":"Eliminar encomendas", "order:export":"Exportar encomendas e relatórios",
    "catalog:write":"Editar catálogos", "catalog:delete":"Eliminar registos do catálogo",
    "catalog:export":"Exportar catálogos", "payment:manage":"Registar pagamentos e reembolsos",
    "order:cancel":"Cancelar encomendas", "order:assign":"Atribuição e operações em massa",
    "team:manage":"Gerir pessoas e cargos", "settings:manage":"Administrar empresa",
}


def custom_role(tenant, role_id):
    return next((r for r in tenant.get("custom_roles", []) if r.get("id") == role_id), None) if role_id else None


def user_permissions(user, tenant):
    role_id = user.get("custom_role_id")
    if role_id:
        profile = custom_role(tenant, role_id)
        return set(profile.get("permissions", [])) & CUSTOM_PERMS if profile else set()
    return PERMS[effective_role(user.get("role"))]


def user_role_label(user, tenant):
    profile = custom_role(tenant, user.get("custom_role_id"))
    if user.get("custom_role_id"):
        return profile["name"] if profile else "Cargo indisponível"
    return ROLE_LABELS[effective_role(user.get("role"))]

TENANT_COLLECTIONS = {"inventory", "orders", "order_events", "documents", "customers", "suppliers", "products",
                      "teams", "notifications", "invites", "quotes", "support_tickets", "order_links", "recurrences", "security_events", "integration_keys", "webhook_deliveries", "order_templates",
                      "shipments", "purchases", "order_tasks", "messages", "handovers", "stock_archive",
                      "cases", "payment_requests", "automations", "client_links",
                      "requests", "waitlist", "photos", "approvals", "campaigns", "follow_ups", "vouchers", "cargo_runs"}


def env_name() -> str:
    return "live" if os.environ.get("CLERK_PUBLISHABLE_KEY", "").startswith("pk_live_") else "preview"


def in_env() -> dict:
    return {"env": {"$in": [env_name(), None]}}


def effective_role(role) -> str:
    return role if role in ROLES else DEFAULT_ROLE


def forbid(message: str = "Não tem permissão para esta ação."):
    raise HTTPException(status_code=403, detail=message)


def not_found(what: str = "Registo"):
    raise HTTPException(status_code=404, detail=f"{what} não encontrado.")


class Scoped:
    """Acesso a uma coleção limitado a uma empresa. O filtro não pode ser substituído por quem chama."""

    def __init__(self, name: str, tenant_id: str):
        if name not in TENANT_COLLECTIONS:
            raise ValueError(name)
        self.coll = db[name]
        self.tenant_id = tenant_id

    def _q(self, query=None) -> dict:
        # Os registos eliminados ficam guardados, mas nunca são devolvidos nem alterados.
        return {**(query or {}), "tenant_id": self.tenant_id, "is_deleted": {"$ne": True}}

    async def find(self, query=None, sort=None, skip=0, limit=1000, projection=None) -> list:
        cursor = self.coll.find(self._q(query), {**(projection or {}), "_id": 0}, **session_args())
        if sort:
            cursor = cursor.sort(sort)
        return await cursor.skip(skip).limit(limit).to_list(limit)

    async def find_one(self, query=None, projection=None):
        return await self.coll.find_one(self._q(query), {**(projection or {}), "_id": 0}, **session_args())

    async def count(self, query=None) -> int:
        return await self.coll.count_documents(self._q(query), **session_args())

    async def insert(self, doc: dict):
        await self.coll.insert_one({**doc, "tenant_id": self.tenant_id}, **session_args())

    async def insert_many(self, docs: list):
        if docs:
            await self.coll.insert_many([{**d, "tenant_id": self.tenant_id} for d in docs], **session_args())

    async def update_one(self, query, update, upsert=False):
        return await self.coll.update_one(self._q(query), update, upsert=upsert, **session_args())

    async def update_many(self, query, update):
        return await self.coll.update_many(self._q(query), update, **session_args())

    async def remove(self, query, by: str = "") -> int:
        """Eliminação reversível: marca os registos e devolve quantos foram marcados."""
        result = await self.coll.update_many(self._q(query), {
            "$set": {"is_deleted": True, "deleted_at": now_iso(), "deleted_by": by}}, **session_args())
        return result.modified_count

    async def aggregate(self, pipeline: list) -> list:
        stages = [{"$match": self._q()}, *pipeline]
        return await self.coll.aggregate(stages, **session_args()).to_list(1000)


@dataclass
class Principal:
    user_id: str
    email: str
    name: str
    role: str
    team_id: str | None
    notify: dict
    tenant: dict
    location_ids: list[str] | None = None
    custom_role_id: str | None = None

    @property
    def tenant_id(self) -> str:
        return self.tenant["id"]

    def can(self, action: str) -> bool:
        return action in user_permissions({"role": self.role, "custom_role_id": self.custom_role_id}, self.tenant)

    def repo(self, name: str) -> Scoped:
        return Scoped(name, self.tenant_id)

    def _restricted(self) -> bool:
        return self.role == "member" or bool(self.custom_role_id)

    def order_scope(self) -> dict:
        """Predicado de visibilidade das encomendas, aplicado antes de paginar ou agregar."""
        scope = {"assignee_id": self.user_id} if self._restricted() and self.tenant.get("member_access") == "own_only" else {}
        if self._restricted() and self.location_ids:
            scope["location_id"] = {"$in": self.location_ids}
        return scope

    def owns(self, order: dict) -> bool:
        return order.get("assignee_id") == self.user_id

    def edit_scope(self) -> dict:
        scope = {"assignee_id": self.user_id} if self._restricted() and self.tenant.get("member_access") != "edit_all" else {}
        if self._restricted() and self.location_ids:
            scope["location_id"] = {"$in": self.location_ids}
        return scope

    def can_edit(self, order: dict) -> bool:
        if not self.can("order:update") or (self._restricted() and self.location_ids and order.get("location_id") not in self.location_ids):
            return False
        if self._restricted() and self.tenant.get("member_access") != "edit_all":
            return self.owns(order)
        return True

    def can_assign(self) -> bool:
        return self.can("order:assign") or (not self.custom_role_id and self.tenant.get("member_access") == "edit_all")


def _clerk_profile(user_id: str) -> dict:
    resp = requests.get(f"https://api.clerk.com/v1/users/{user_id}", timeout=10,
                        headers={"Authorization": f"Bearer {os.environ['CLERK_SECRET_KEY']}",
                                 "User-Agent": "emergent-app"})
    resp.raise_for_status()
    data = resp.json()
    emails = data.get("email_addresses") or []
    verified = [e["email_address"].lower() for e in emails
                if (e.get("verification") or {}).get("status") == "verified"]
    primary = next((e["email_address"].lower() for e in emails if e["id"] == data.get("primary_email_address_id")),
                   verified[0] if verified else "")
    name = " ".join(x for x in (data.get("first_name"), data.get("last_name")) if x).strip()
    return {"email": primary, "emails": verified, "name": (name or primary.split("@")[0] or "Utilizador")[:80]}


async def current_user(request: Request, auth: dict = Depends(require_user)) -> dict:
    """O utilizador autenticado, lido da base de dados em cada pedido."""
    # A API só aceita o cabeçalho Authorization: um cookie de sessão sozinho não autoriza pedidos.
    if not request.headers.get("authorization", "").lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Sessão em falta.")
    uid = auth["user_id"]
    user = await db.users.find_one({"user_id": uid}, {"_id": 0})
    if user is None:
        profile = await run_in_threadpool(_clerk_profile, uid)
        doc = {"user_id": uid, **profile, "tenant_id": None, "role": None, "team_id": None,
               "notify": dict(DEFAULT_NOTIFY), "env": env_name(), "created_at": now_iso()}
        try:
            await db.users.insert_one(dict(doc))
        except DuplicateKeyError:
            pass
        user = await db.users.find_one({"user_id": uid}, {"_id": 0})
    if user.get("env") != env_name():
        await db.users.update_one({"user_id": uid}, {"$set": {"env": env_name()}})
    return user


async def current_principal(user: dict = Depends(current_user)) -> Principal:
    tenant = await db.tenants.find_one({"id": user.get("tenant_id")}, {"_id": 0}) if user.get("tenant_id") else None
    if tenant is None:
        raise HTTPException(status_code=409, detail="Conclua a configuração da empresa para continuar.")
    return principal_for_user(user, tenant)


def principal_for_user(user, tenant):
    return Principal(user_id=user["user_id"], email=user.get("email", ""), name=user.get("name", ""),
                     role="member" if user.get("custom_role_id") else effective_role(user.get("role")), team_id=user.get("team_id"),
                     notify={**DEFAULT_NOTIFY, **(user.get("notify") or {})}, tenant=tenant, location_ids=user.get("location_ids"),
                     custom_role_id=user.get("custom_role_id"))


def require(action: str):
    """Dependência de rota: nega por omissão quando a função não inclui a ação."""
    async def check(principal: Principal = Depends(current_principal)) -> Principal:
        if not principal.can(action):
            forbid()
        return principal
    return check


async def tenant_members(tenant_id: str) -> list:
    rows = await db.users.find(
        {"tenant_id": tenant_id, **in_env()},
        {"_id": 0, "user_id": 1, "name": 1, "email": 1, "role": 1, "team_id": 1, "location_ids": 1, "custom_role_id": 1, "membership_revision": 1,
         "absences": 1, "workdays": 1, "max_load": 1, "skills": 1},
    ).sort("name", 1).to_list(500)
    tenant = await db.tenants.find_one({"id":tenant_id},{"_id":0,"custom_roles":1}) if any(r.get("custom_role_id") for r in rows) else {}
    for row in rows:
        row["role"] = "member" if row.get("custom_role_id") else effective_role(row.get("role"))
        perms=user_permissions(row,tenant or {})
        row["can_receive_orders"] = {"order:read","order:update"} <= perms
    return rows
