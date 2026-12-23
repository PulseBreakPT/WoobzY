"""Standalone Cais demo. No live database, cross-device accounts or outbound services.

The browser holds an opaque snapshot and a separate HttpOnly cookie. Each call
opens an isolated copy for one request. A successful response commits a new
snapshot to the caller, so sleeping/replacing a free container loses no copy.
"""
import base64
import hashlib
import json
import os
import re
import secrets
import zlib
from pathlib import Path
from typing import Literal

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import APIRouter, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from mongomock_motor import AsyncMongoMockClient
from pydantic import BaseModel, Field, ValidationError

from runtime_mode import MODE
from web import CaisFrontend
from demo_store import store

COOKIE = "__Host-cais-demo"
DAYS = 30
MAX_DATA = 600_000
MAX_REQUEST = 1_000_000
# Only local operations. Never mount Clerk, admin, public links, invitations,
# storage, integrations, recurring jobs, or the real API on this service.
ALLOWED = frozenset("""
me workspace workspace/demo workspace/statuses workspace/priorities
workspace/custom-fields workspace/audit workspace/backup
team team/members/{user_id} team/teams team/teams/{team_id} team/roles team/roles/{role_id} team/people
dashboard search notifications notifications/read shift-summary
customers customers/batch suppliers/batch products/batch customers/{item_id} customers/{customer_id}/contact-attempts customers/{customer_id}/consent customers/{customer_id}/privacy-export
suppliers suppliers/{item_id} suppliers/{supplier_id}/performance products products/{item_id} products/{item_id}/codes
locations inventory/{product_id} inventory/{product_id}/movement orders orders/{order_id} orders/{order_id}/status orders/{order_id}/progress orders/{order_id}/storage-position
orders/{order_id}/notes orders/{order_id}/complete orders/{order_id}/cancel orders/{order_id}/payments orders/{order_id}/payments.csv orders/{order_id}/pdf orders/{order_id}/block
orders/{order_id}/line-operation orders/{order_id}/template orders/bulk-status
order-templates order-templates/{template_id} product-lookup order-assistance order-assistance/validate-items
quotes quotes/{quote_id} quotes/{quote_id}/pdf quotes/{quote_id}/cancel quotes/{quote_id}/convert
export/orders.csv export/{kind}.csv reports/orders
workspace/business-rules operations/alerts messages messages/{message_id} counter
shipments shipments/reorder shipments/{shipment_id} shipments/{shipment_id}/state shipments/{shipment_id}/done shipments/{shipment_id}/fail
shipments/{shipment_id}/extend shipments/{shipment_id}/photo shipments/{shipment_id}/qr
orders/{order_id}/shipments orders/{order_id}/modality orders/{order_id}/shipping-fee orders/{order_id}/cancel-lines orders/{order_id}/returns
orders/{order_id}/approval orders/{order_id}/confirm orders/{order_id}/reopen orders/{order_id}/split orders/{order_id}/merge
orders/{order_id}/tasks orders/{order_id}/use-stock order-assistance/plan tasks tasks/{task_id}
purchases purchases/needs purchases/{purchase_id} purchases/{purchase_id}/action purchases/{purchase_id}/receive purchases/{purchase_id}/claims/{claim_id}
stock stock/count stock/transfer stock/{product_id}/entry
customers/{customer_id}/summary customers/{customer_id}/merge {kind}/{item_id}/archive products/{product_id}/history product-categories
team/members/{user_id}/availability team/members/{user_id}/handover team/metrics handovers handovers/{handover_id}/confirm
sales sales/related loyalty customers/{customer_id}/redeem automations automations/{automation_id}
client-area/{kind}/{item_id} client-area/{kind}/{item_id}/pdf/{ref_id} reviews orders/{order_id}/review orders/{order_id}/review/handled
customers-cooling customers/{customer_id}/cooling-contact cases cases/{case_id} orders/{order_id}/warranty
shipments/route shipments/{shipment_id}/on-my-way
accounts accounts.csv accounts/{customer_id}/remind accounts/{customer_id}/receive payment-requests payment-requests/{request_id} orders/{order_id}/payment-requests
requests requests/read requests/{request_id} requests/{request_id}/action waitlist waitlist/{wait_id} orders/{order_id}/photos orders/{order_id}/photos/{photo_id}
approvals approvals/{approval_id}/answer orders/{order_id}/approvals shipments/{shipment_id}/check
customers/{customer_id}/timeline price-groups customer-groups follow-ups follow-ups/{follow_id} agenda agenda/done message-templates customers/{customer_id}/messages
campaigns campaigns/{campaign_id} campaigns/{campaign_id}/sent orders/{order_id}/plan orders/{order_id}/voucher vouchers vouchers/{voucher_id}/cancel analysis/customers
customers/{customer_id}/anonymise billing billing.csv orders/{order_id}/invoice analysis/compare ask
""".split())


class Operation(BaseModel):
    method: Literal["GET", "POST", "PUT", "DELETE", "PATCH"]
    path: str = Field(max_length=8192)
    state: str | None = Field(None, max_length=850_000)
    body: dict | None = None


def app_base():
    return FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def business_routes():
    from authz import current_user
    from routes_workspace import router as workspace
    from routes_catalog import router as catalog
    from routes_insights import router as insights
    from routes_orders import router as orders
    from routes_commercial import router as commercial
    from routes_advanced import router as advanced
    from routes_order_assistance import router as assistance
    from routes_inventory import router as inventory
    from routes_flow import router as flow
    from routes_shipments import router as shipments
    from routes_purchasing import router as purchasing
    from routes_stock import router as stock
    from routes_people import router as people
    from messages import router as messages
    from routes_sales import router as sales
    from routes_care import router as care
    from routes_planning import router as planning
    from routes_finance import router as finance
    from routes_analysis import router as analysis
    from automation import router as automation
    from routes_requests import router as requests
    from routes_approvals import router as approvals
    from routes_relations import router as relations

    # Private in-process dispatcher. The authenticated owner exists only inside
    # the current snapshot. Never override dependencies on the production app.
    inner = app_base()

    async def owner():
        user = await store.users.find_one({"demo_owner": True}, {"_id": 0})
        if not user:
            raise HTTPException(401, "Sessão de demonstração inválida.")
        return user

    inner.dependency_overrides[current_user] = owner
    local = APIRouter()
    for router in (workspace, catalog, insights, orders, commercial, advanced, assistance, inventory, flow, shipments, purchasing, stock, people, messages, sales, care, planning, finance, analysis, automation, requests, approvals, relations):
        local.routes.extend(r for r in router.routes if r.path.removeprefix("/api/") in ALLOWED)
    inner.include_router(local)
    return inner


async def seed():
    from core import new_id, now_iso
    from routes_workspace import OnboardingIn, onboarding
    user = {"name": "Alex Silva", "email": "alex@cais.example", "user_id": new_id(),
            "tenant_id": None, "demo_owner": True, "env": "preview", "created_at": now_iso()}
    await store.users.insert_one(dict(user))
    tenant = await onboarding(OnboardingIn(name="Armazéns do Sul", sector="retail", demo=True), user)
    tid = tenant["id"]
    await store.tenants.update_one({"id": tid}, {"$set": {"module_flags": {
        "portals": False, "imports": False, "integration": False, "recurrences": False}}})
    for name, role, seqs in (("Inês Costa", "manager", [2, 5, 8]), ("Tomás Reis", "member", [4, 7, 10])):
        uid = new_id()
        await store.users.insert_one({"name": name, "user_id": uid, "tenant_id": tid, "role": role,
                                      "email": name.split()[-1].lower() + "@cais.example", "env": "preview",
                                      "team_id": None, "created_at": now_iso()})
        await store.orders.update_many({"seq": {"$in": seqs}}, {"$set": {"assignee_id": uid}})

    from demo_examples import populate_examples
    await populate_examples(tid)


def binding(cookie):
    return hashlib.sha256(cookie.encode()).hexdigest()


async def restore(cipher, state, cookie):
    try:
        raw = cipher.decrypt(state.encode(), ttl=DAYS * 86400)
        data = json.loads(zlib.decompress(raw))
        if data.get("version") != 1 or not secrets.compare_digest(data["device"], binding(cookie)):
            raise InvalidToken
    except (InvalidToken, ValueError, zlib.error, KeyError):
        raise HTTPException(401, "Esta cópia expirou ou pertence a outro navegador.") from None
    for name, rows in data["collections"].items():
        if rows:
            await store[name].insert_many(rows)


async def snapshot(cipher, cookie):
    collections = {}
    total = 0
    for name in await store.current.get().list_collection_names():
        docs = await store[name].find({}, {"_id": 0}).to_list(1001)
        total += len(docs)
        if total > 1000:
            raise HTTPException(413, "A demonstração atingiu o limite de registos. Exporte uma cópia antes de repor.")
        if docs:
            collections[name] = docs
    raw = json.dumps({"version": 1, "device": binding(cookie), "collections": collections},
                     ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    if len(raw) > MAX_DATA:
        raise HTTPException(413, "A demonstração está cheia. Exporte uma cópia antes de repor.")
    return cipher.encrypt(zlib.compress(raw, 3)).decode()


async def read_operation(request):
    if request.headers.get("x-cais-demo") != "1" or request.headers.get("sec-fetch-site", "same-origin") != "same-origin":
        raise HTTPException(403, "Pedido inválido.")
    raw = bytearray()
    async for chunk in request.stream():
        if len(raw) + len(chunk) > MAX_REQUEST:
            raise HTTPException(413, "Pedido demasiado grande.")
        raw.extend(chunk)
    try:
        op = Operation.model_validate_json(raw)
    except ValidationError:
        raise HTTPException(422, "Pedido inválido.") from None
    path = op.path.partition("?")[0]
    if not re.fullmatch(r"/[a-zA-Z0-9._/-]+", path) or ".." in path or "//" in path or "#" in op.path:
        raise HTTPException(400, "Endereço inválido.")
    if not op.state and (op.path, op.method) != ("/me", "GET"):
        raise HTTPException(401, "Abra primeiro a demonstração.")
    return op


def create_demo_app(root: Path):
    from core import db
    if MODE != "demo" or db is not store:
        raise RuntimeError("The demo must run in its own process without production credentials")
    if not (root / "index.html").is_file():
        raise RuntimeError("Missing frontend build")
    cipher = Fernet(os.environ["CAIS_DEMO_KEY"].encode())
    inner = business_routes()
    app = app_base()

    @app.middleware("http")
    async def headers(request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Content-Security-Policy"] = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
        return response

    @app.get("/api/health")
    @app.get("/api/ready")
    def health():
        return {"status": "demo", "production_ready": False}

    @app.get("/api/clerk/config")
    def config():
        return {"enabled": False, "demo": True}

    @app.post("/api/demo")
    async def demo(request: Request):
        op = await read_operation(request)
        device = request.cookies.get(COOKIE, "")
        if not re.fullmatch(r"[a-zA-Z0-9_-]{43}", device):
            if op.state:
                raise HTTPException(401, "O navegador já não tem a sessão desta cópia.")
            device = secrets.token_urlsafe(32)
        client = AsyncMongoMockClient()
        token = store.current.set(client["sandbox"])
        try:
            await store.inventory.create_index([("tenant_id", 1), ("product_id", 1), ("location_id", 1)], unique=True)
            if op.state:
                await restore(cipher, op.state, device)
            else:
                await seed()
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=inner),
                                         base_url="https://sandbox.invalid", trust_env=False) as local:
                result = await local.request(op.method, "/api" + op.path, json=op.body)
            if result.status_code >= 400:
                # As regras explicam-se em texto; só o detalhe técnico de validação fica genérico.
                if result.status_code == 422 and not isinstance(result.json().get("detail"), str):
                    raise HTTPException(422, "Reveja os campos do formulário e tente novamente.")
                return JSONResponse(result.json(), status_code=result.status_code)
            updated = not op.state or op.method != "GET" or op.path.partition("?")[0] in (
                "/notifications", "/workspace/backup")
            response = JSONResponse({
                "state": await snapshot(cipher, device) if updated else None,
                "status": result.status_code,
                "type": result.headers.get("content-type"),
                "disposition": result.headers.get("content-disposition"),
                "content": base64.b64encode(result.content).decode(),
            })
            if updated:
                response.set_cookie(COOKIE, device, secure=True, httponly=True, samesite="strict",
                                    path="/", max_age=DAYS * 86400)
            return response
        finally:
            store.current.reset(token)
            client.close()

    app.mount("/", CaisFrontend(directory=root, html=True))
    return app
