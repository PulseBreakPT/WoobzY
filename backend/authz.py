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

TENANT_COLLECTIONS = {"inventory", "orders", "order_events", "documents", "customers", "suppliers", "products",
                      "teams", "notifications", "invites", "quotes", "support_tickets", "order_links", "recurrences", "security_events", "integration_keys", "webhook_deliveries", "order_templates"}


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
        cursor = self.coll.find(self._q(query), {**(projection or {}), "_id": 0})
        if sort:
            cursor = cursor.sort(sort)
        return await cursor.skip(skip).limit(limit).to_list(limit)

    async def find_one(self, query=None, projection=None):
        return await self.coll.find_one(self._q(query), {**(projection or {}), "_id": 0})

    async def count(self, query=None) -> int:
        return await self.coll.count_documents(self._q(query))

    async def insert(self, doc: dict):
        await self.coll.insert_one({**doc, "tenant_id": self.tenant_id})

    async def insert_many(self, docs: list):
        if docs:
            await self.coll.insert_many([{**d, "tenant_id": self.tenant_id} for d in docs])

    async def update_one(self, query, update, upsert=False):
        return await self.coll.update_one(self._q(query), update, upsert=upsert)

    async def update_many(self, query, update):
        return await self.coll.update_many(self._q(query), update)

    async def remove(self, query, by: str = "") -> int:
        """Eliminação reversível: marca os registos e devolve quantos foram marcados."""
        result = await self.coll.update_many(self._q(query), {
            "$set": {"is_deleted": True, "deleted_at": now_iso(), "deleted_by": by}})
        return result.modified_count

    async def aggregate(self, pipeline: list) -> list:
        stages = [{"$match": self._q()}, *pipeline]
        return await self.coll.aggregate(stages).to_list(1000)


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

    @property
    def tenant_id(self) -> str:
        return self.tenant["id"]

    def can(self, action: str) -> bool:
        return action in PERMS[self.role]

    def repo(self, name: str) -> Scoped:
        return Scoped(name, self.tenant_id)

    def _restricted(self) -> bool:
        return self.role == "member"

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
        return self.can("order:assign") or self.tenant.get("member_access") == "edit_all"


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
    return Principal(user_id=user["user_id"], email=user.get("email", ""), name=user.get("name", ""),
                     role=effective_role(user.get("role")), team_id=user.get("team_id"),
                     notify={**DEFAULT_NOTIFY, **(user.get("notify") or {})}, tenant=tenant, location_ids=user.get("location_ids"))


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
        {"_id": 0, "user_id": 1, "name": 1, "email": 1, "role": 1, "team_id": 1, "location_ids": 1},
    ).sort("name", 1).to_list(500)
    for row in rows:
        row["role"] = effective_role(row.get("role"))
    return rows
