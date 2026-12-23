"""Voltas do Cais Carga: em que dias passa um veículo perto do cliente e a que horas chega cada encomenda.

É uma fotografia que o Cais Carga manda e substitui. Quando deixa de chegar, diz-se a hora da última e
não se propõem datas a partir dela."""
import re
from datetime import datetime, timedelta, timezone
from typing import Literal

from pydantic import BaseModel, Field

from core import now_iso

DAY = r"^\d{4}-\d{2}-\d{2}$"
CLOCK = r"^([01]\d|2[0-3]):[0-5]\d$|^$"


class StopIn(BaseModel):
    order: str = Field("", max_length=60)
    post: str = Field("", max_length=8, pattern=r"^(\d{4}(-\d{3})?)?$")
    eta: str = Field("", max_length=5, pattern=CLOCK)
    told: str = Field("", max_length=5, pattern=CLOCK)
    state: Literal["wait", "here", "done", "failed"] = "wait"


class RunIn(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    name: str = Field("", max_length=160)
    date: str = Field(pattern=DAY)
    start: str = Field("", max_length=5, pattern=CLOCK)
    vehicle: str = Field("", max_length=160)
    driver: str = Field("", max_length=120)
    state: Literal["planned", "out", "done"]
    open: bool = False
    free: float = Field(0, ge=0, le=100, allow_inf_nan=False)
    kg: float = Field(0, ge=0, le=100_000, allow_inf_nan=False)
    back: str = Field("", max_length=5, pattern=CLOCK)
    late: int = Field(0, ge=-1440, le=1440)
    gps: bool = False
    stops: list[StopIn] = Field(default_factory=list, max_length=60)


class RunsIn(BaseModel):
    runs: list[RunIn] = Field(max_length=200)


def postal_code(address) -> str:
    # O último que parece código postal: o número da porta vem antes.
    return (re.findall(r"\b\d{4}-\d{3}\b", address or "") or re.findall(r"\b\d{4}\b(?=\s+[^\W\d_])", address or "") or [""])[-1]


def age_minutes(at) -> float:
    try:
        return (datetime.now(timezone.utc) - datetime.fromisoformat(at)).total_seconds() / 60
    except (TypeError, ValueError):
        return 1e9


async def save_runs(p, body):
    # Uma só fotografia por empresa: a nova substitui a anterior.
    await p.repo("cargo_runs").update_one({"id": "runs"}, {"$set": {"id": "runs", "at": now_iso(), "runs": [r.model_dump() for r in body.runs]}}, upsert=True)


async def near_days(p, address, today, ready=None) -> list:
    """Voltas por sair, com espaço, que já param na mesma zona postal. Primeiro a mesma, depois as vizinhas."""
    post = postal_code(address)
    if not post:
        return []
    kept = await p.repo("cargo_runs").find_one({"id": "runs"})
    if not kept or age_minutes(kept.get("at")) > 24 * 60:
        return []
    found = {}
    for run in kept["runs"]:
        if run["state"] != "planned" or not run["open"] or run["date"] < max(today, ready or today):
            continue
        close = [(0 if s["post"][:4] == post[:4] else 1, s) for s in run["stops"] if s["post"] and s["post"][:3] == post[:3]]
        if not close:
            continue
        rank, stop = min(close, key=lambda x: x[0])
        row = {"date": run["date"], "same": rank == 0, "around": stop["eta"], "free": round(run["free"]), "kg": round(run["kg"]), "vehicle": run["vehicle"]}
        best = found.get(run["date"])
        if not best or (rank, -row["free"]) < (0 if best["same"] else 1, -best["free"]):
            found[run["date"]] = row
    return sorted(sorted(found.values(), key=lambda r: (not r["same"], r["date"]))[:3], key=lambda r: r["date"])


async def order_run(p, number, today):
    """Onde vai esta encomenda agora, para quem atende o telefone."""
    kept = await p.repo("cargo_runs").find_one({"id": "runs"})
    since = (datetime.fromisoformat(today) - timedelta(days=1)).date().isoformat()
    for run in sorted((kept or {}).get("runs", []), key=lambda r: (r["state"] != "out", r["date"])):
        for index, stop in enumerate(run["stops"]):
            if stop["order"] and stop["order"] == number and run["date"] >= since:
                return {"date": run["date"], "state": run["state"], "stop": stop["state"], "eta": stop["eta"], "told": stop["told"],
                        "before": sum(s["state"] in ("wait", "here") for s in run["stops"][:index]), "vehicle": run["vehicle"], "driver": run["driver"],
                        "gps": run["gps"], "at": kept["at"], "old": age_minutes(kept["at"]) > 90}
    return None


async def key_warning(p):
    """A chave do Cais Carga que acaba dentro de 14 dias, ou acabou há menos de 30."""
    now = datetime.now(timezone.utc)
    rows = await p.repo("integration_keys").find({"cargo": True, "renewed": {"$ne": True}}, projection={"id": 1, "name": 1, "expires_at": 1}, limit=50)
    if not rows:
        return None
    last = max(rows, key=lambda r: r["expires_at"])
    ends = last["expires_at"]
    if not (now - timedelta(days=30)).isoformat() < ends < (now + timedelta(days=14)).isoformat():
        return None
    return {**last, "expired": ends < now.isoformat()}
