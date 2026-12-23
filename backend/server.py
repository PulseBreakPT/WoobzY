import asyncio
import logging
import os

from fastapi import FastAPI, Request
from starlette.middleware.cors import CORSMiddleware

from clerk_auth import clerk_router
from core import client, db
from routes_catalog import router as catalog_router
from routes_insights import router as insights_router, scheduled_alerts
from routes_orders import router as orders_router
from routes_order_assistance import router as order_assistance_router
from routes_workspace import router as workspace_router
from routes_commercial import router as commercial_router
from routes_advanced import router as advanced_router, run_recurrences
from cargo import router as cargo_router
from integration import router as integration_router, run_webhooks
from plans import router as plans_router
from routes_inventory import router as inventory_router
from routes_flow import router as flow_router
from routes_shipments import router as shipments_router
from routes_purchasing import router as purchasing_router
from routes_stock import router as stock_router
from routes_people import router as people_router
from messages import router as messages_router, run_messages
from routes_sales import router as sales_router
from routes_care import router as care_router
from routes_planning import router as planning_router
from routes_finance import router as finance_router
from routes_analysis import router as analysis_router
from automation import router as automation_router
from routes_requests import router as requests_router
from routes_approvals import router as approvals_router
from routes_relations import router as relations_router
from uow import detect_transactions

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")

app = FastAPI(title="Cais · Gestão de encomendas")

app.include_router(clerk_router)  # /api/clerk/config and /api/__clerk/*
app.include_router(workspace_router)
app.include_router(catalog_router)
app.include_router(orders_router)
app.include_router(order_assistance_router)
app.include_router(insights_router)
app.include_router(commercial_router)
app.include_router(advanced_router)
app.include_router(integration_router)
app.include_router(cargo_router)
app.include_router(plans_router)
for extra in (inventory_router, flow_router, shipments_router, purchasing_router, stock_router, people_router, messages_router,
              sales_router, care_router, planning_router, finance_router, analysis_router, automation_router,
              requests_router, approvals_router, relations_router):
    app.include_router(extra)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in os.environ.get("CORS_ORIGINS", "").split(",") if origin.strip()],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition"],
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    if request.url.path.startswith("/api/") and not request.url.path.startswith("/api/__clerk"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


@app.get("/api/health")
async def health():
    return {"status": "ok"}

@app.get("/api/ready")
async def readiness():
    from fastapi import HTTPException
    try:
        await asyncio.wait_for(db.command("ping"), timeout=3)
    except Exception:
        raise HTTPException(503,"Serviço de dados indisponível.")
    return {"status":"ready"}


@app.on_event("startup")
async def create_indexes():
    if not await detect_transactions():
        logging.warning("MongoDB sem transações: o módulo de stock fica desligado. Use um replica set para o ativar.")
    await db.users.create_index("user_id", unique=True)
    await db.users.create_index("tenant_id")
    await db.tenants.create_index("id", unique=True)
    await db.invites.create_index([("email", 1), ("status", 1)])
    for name in ("orders", "customers", "suppliers", "products", "teams", "documents", "invites", "quotes", "support_tickets", "order_links", "recurrences", "security_events", "integration_keys", "webhook_deliveries", "order_templates",
                 "shipments", "purchases", "order_tasks", "messages", "handovers", "cases", "payment_requests", "automations", "client_links",
                 "requests", "waitlist", "photos", "approvals", "campaigns", "follow_ups", "vouchers", "cargo_runs"):
        await db[name].create_index([("tenant_id", 1), ("id", 1)], unique=True)
    await db.orders.create_index([("tenant_id", 1), ("is_closed", 1), ("due_sort", 1)])
    await db.orders.create_index([("tenant_id", 1), ("assignee_id", 1)])
    await db.orders.create_index([("tenant_id", 1), ("customer_id", 1), ("created_at", -1)])
    await db.inventory.create_index([("tenant_id", 1), ("product_id", 1), ("location_id", 1)], unique=True)
    await db.shipments.create_index([("tenant_id", 1), ("state", 1), ("date", 1)])
    await db.shipments.create_index([("tenant_id", 1), ("order_id", 1)])
    await db.shipments.create_index([("tenant_id", 1), ("code", 1)])
    await db.purchases.create_index([("tenant_id", 1), ("state", 1), ("created_at", -1)])
    await db.purchases.create_index([("tenant_id", 1), ("request_id", 1)], unique=True)
    await db.order_tasks.create_index([("tenant_id", 1), ("order_id", 1)])
    await db.messages.create_index([("tenant_id", 1), ("key", 1)], unique=True)
    await db.messages.create_index([("state", 1), ("channel", 1), ("created_at", 1)])
    await db.approvals.create_index([("tenant_id", 1), ("order_id", 1), ("state", 1)])
    await db.photos.create_index([("tenant_id", 1), ("order_id", 1)])
    await db.requests.create_index([("tenant_id", 1), ("state", 1), ("reply_by", 1)])
    await db.waitlist.create_index([("tenant_id", 1), ("state", 1), ("created_at", 1)])
    await db.follow_ups.create_index([("tenant_id", 1), ("state", 1), ("due", 1)])
    await db.follow_ups.create_index([("tenant_id", 1), ("customer_id", 1)])
    await db.vouchers.create_index([("tenant_id", 1), ("code", 1)], unique=True)
    await db.order_links.create_index("token_hash", unique=True)
    await db.client_links.create_index("token_hash", unique=True)
    await db.payment_requests.create_index("code", unique=True)
    await db.payment_requests.create_index([("tenant_id", 1), ("order_id", 1)])
    await db.cases.create_index([("tenant_id", 1), ("order_id", 1)])
    await db.integration_keys.create_index("token_hash", unique=True)
    await db.order_events.create_index([("tenant_id",1),("at",1),("id",1)])
    await db.order_links.create_index([("tenant_id", 1), ("order_id", 1), ("expires_at", 1)])
    await db.recurrences.create_index([("env", 1), ("active", 1), ("next_on", 1)])
    await db.orders.create_index([("tenant_id", 1), ("is_closed", 1), ("updated_at", 1)])
    await db.orders.create_index([("tenant_id", 1), ("location_id", 1), ("is_closed", 1)])
    await db.orders.create_index([("tenant_id", 1), ("quote_id", 1)], unique=True, partialFilterExpression={"quote_id": {"$type": "string"}})
    await db.orders.create_index([("tenant_id", 1), ("created_by", 1), ("request_id", 1)], unique=True, partialFilterExpression={"request_id": {"$type": "string"}})
    await db.quotes.create_index([("tenant_id", 1), ("state", 1), ("updated_at", -1)])
    await db.quotes.create_index([("tenant_id", 1), ("created_by", 1), ("request_id", 1)], unique=True, partialFilterExpression={"request_id": {"$type": "string"}})
    await db.support_tickets.create_index([("env", 1), ("state", 1), ("updated_at", -1)])
    await db.order_events.create_index([("tenant_id", 1), ("order_id", 1), ("at", -1)])
    await db.notifications.create_index([("tenant_id", 1), ("user_id", 1), ("created_at", -1)])
    await db.notifications.create_index(
        [("tenant_id", 1), ("user_id", 1), ("key", 1)], unique=True,
        partialFilterExpression={"key": {"$type": "string"}})


async def alert_loop():
    while True:
        try:
            await scheduled_alerts()
        except Exception:
            logging.exception("Operational alert cycle failed")
        try:
            await run_recurrences()
        except Exception:
            logging.exception("Recurrence cycle failed")
        try:
            await run_webhooks()
        except Exception:
            logging.exception("Webhook cycle failed")
        try:
            await run_messages()
        except Exception:
            logging.exception("Customer message cycle failed")
        await asyncio.sleep(300)


@app.on_event("startup")
async def start_alerts():
    app.state.alert_task = asyncio.create_task(alert_loop())


@app.on_event("shutdown")
async def shutdown_db_client():
    task = getattr(app.state, "alert_task", None)
    if task:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
    client.close()

# Optional on Emergent; required in the standalone production container.
from pathlib import Path
from web import CaisFrontend

frontend_build = Path(os.environ.get("CAIS_FRONTEND_DIR", str(Path(__file__).resolve().parent.parent / "frontend" / "build")))
if (frontend_build / "index.html").is_file():
    app.mount("/", CaisFrontend(directory=frontend_build, html=True), name="cais-frontend")
elif os.environ.get("CAIS_FRONTEND_DIR"):
    raise RuntimeError("Cais frontend build is missing")
