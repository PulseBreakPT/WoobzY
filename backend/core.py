import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from runtime_mode import MODE
from motor.motor_asyncio import AsyncIOMotorClient
from operational import rules
from contact_search import fold, text_query

if MODE == "demo":
    from demo_store import store as db
    client = None
else:
    client = AsyncIOMotorClient(os.environ["MONGO_URL"])
    db = client[os.environ["DB_NAME"]]

HEX_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")
ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
TONES = ["neutral", "blue", "amber", "red", "green"]
NO_DUE = "9999-12-31"

DEFAULT_BRAND = {"primary": "#c7102e", "accent": "#ffda08"}
DEFAULT_PRIORITIES = [("Baixa", "neutral"), ("Normal", "blue"), ("Alta", "amber"), ("Urgente", "red")]
# Cada setor começa com um fluxo de estados próprio; a empresa pode alterá-lo nas definições.
SECTORS = {
    "retail": ("Comércio e retalho", [
        ("Nova", "blue", False), ("Confirmada", "neutral", False), ("Em preparação", "amber", False),
        ("A aguardar fornecedor", "red", False), ("Pronta", "green", False),
        ("Entregue", "green", True), ("Cancelada", "neutral", True)]),
    "industry": ("Indústria e produção", [
        ("Nova", "blue", False), ("Confirmada", "neutral", False), ("Em produção", "amber", False),
        ("Controlo de qualidade", "amber", False), ("Pronta para expedição", "green", False),
        ("Entregue", "green", True), ("Cancelada", "neutral", True)]),
    "services": ("Serviços e reparações", [
        ("Novo pedido", "blue", False), ("Orçamentado", "neutral", False), ("Aprovado", "green", False),
        ("Em execução", "amber", False), ("Concluído", "green", True), ("Cancelado", "neutral", True)]),
    "food": ("Restauração e alimentar", [
        ("Recebida", "blue", False), ("Confirmada", "neutral", False), ("Em preparação", "amber", False),
        ("Pronta", "green", False), ("Entregue", "green", True), ("Cancelada", "neutral", True)]),
    "logistics": ("Distribuição e logística", [
        ("Recebida", "blue", False), ("Em separação", "amber", False), ("Embalada", "neutral", False),
        ("Expedida", "green", False), ("Entregue", "green", True), ("Devolvida", "red", True),
        ("Cancelada", "neutral", True)]),
    "other": ("Outro setor", [
        ("Nova", "blue", False), ("Em curso", "amber", False), ("A aguardar", "red", False),
        ("Concluída", "green", True), ("Cancelada", "neutral", True)]),
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def today(tz: str = "Europe/Lisbon"):
    return datetime.now(ZoneInfo(tz)).date()


def day(tz: str, offset: int = 0) -> str:
    return (today(tz) + timedelta(days=offset)).isoformat()


def valid_date(value: str) -> bool:
    if not isinstance(value, str) or not ISO_DATE.match(value):
        return False
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except ValueError:
        return False


def public_tenant(tenant: dict) -> dict:
    from policy import policy
    from uow import stock_enabled
    brand = tenant.get("brand", {})
    return {
        **{k: tenant.get(k) for k in ("id", "name", "sector", "prefix", "contact", "statuses", "priorities",
                                      "custom_fields", "fields", "member_access", "has_demo", "created_at")},
        "operational_rules": rules(tenant),
        "locations": tenant.get("locations", []),
        "module_flags": tenant.get("module_flags", {}),
        "shared_inventory": stock_enabled(), "business_rules": policy(tenant),
        "plan": tenant.get("plan") or {"plan":"unlimited","monthly_limit":0},
        "usage": tenant.get("usage") or {},
        "price_groups": tenant.get("price_groups") or [], "message_templates": tenant.get("message_templates") or [],
        "brand": {"primary": brand.get("primary"), "accent": brand.get("accent"),
                  "has_logo": bool(brand.get("logo_path")), "logo_rev": brand.get("logo_rev", 0)},
    }
