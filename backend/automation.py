"""Automatizações à medida: quando acontece isto, com estas condições, faz aquilo. Nunca impedem o trabalho que as chamou."""
import logging
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from authz import Principal, not_found, require, tenant_members
from commercial import cents
from core import new_id, now_iso
from fulfil import today
from planning import plus

router = APIRouter(prefix="/api")
TRIGGERS = {"created": "é criada uma encomenda", "status": "uma encomenda muda para o estado", "ready": "um levantamento fica pronto", "delivered": "tudo foi entregue",
            "payment": "entra um pagamento", "review_low": "o cliente dá uma avaliação baixa", "case": "é aberta uma reclamação", "late": "uma encomenda passa do prazo"}


class Action(BaseModel):
    kind: Literal["task", "notify", "message", "priority"]
    text: str = Field("", max_length=400)
    days: int = Field(0, ge=0, le=365)
    user_id: Optional[str] = Field(None, max_length=64)


class AutomationIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    trigger: Literal["created", "status", "ready", "delivered", "payment", "review_low", "case", "late"]
    status_id: Optional[str] = Field(None, max_length=64)
    min_total_cents: Optional[int] = Field(None, ge=0, le=1_000_000_000_000)
    modality: Literal["", "delivery", "pickup"] = ""
    actions: list[Action] = Field(min_length=1, max_length=5)
    active: bool = True


async def checked(p, body):
    data = body.model_dump()
    data["name"] = data["name"].strip()
    if body.trigger == "status" and not any(s["id"] == body.status_id for s in p.tenant["statuses"]):
        raise HTTPException(422, "Escolha o estado que dá início à automatização.")
    if body.trigger != "status":
        data["status_id"] = None
    members = {m["user_id"] for m in await tenant_members(p.tenant_id)}
    for action in data["actions"]:
        action["text"] = action["text"].strip()
        if action["kind"] != "priority" and not action["text"]:
            raise HTTPException(422, "Escreva o texto de cada ação.")
        if action["user_id"] and action["user_id"] not in members:
            raise HTTPException(422, "Escolha uma pessoa da equipa.")
    if not data["name"]:
        raise HTTPException(422, "Dê um nome à automatização.")
    return data


@router.get("/automations")
async def list_automations(p: Principal = Depends(require("settings:manage"))):
    return {"items": await p.repo("automations").find({}, sort=[("created_at", 1)], limit=100, projection={"_id": 0, "tenant_id": 0})}


@router.post("/automations", status_code=201)
async def create_automation(body: AutomationIn, p: Principal = Depends(require("settings:manage"))):
    if await p.repo("automations").count({}) >= 50:
        raise HTTPException(409, "Pode ter até 50 automatizações.")
    row = {"id": new_id(), **await checked(p, body), "runs": 0, "created_at": now_iso(), "created_by": p.name}
    await p.repo("automations").insert(row)
    return {k: v for k, v in row.items() if k not in ("_id", "tenant_id")}


@router.put("/automations/{automation_id}")
async def update_automation(automation_id: str, body: AutomationIn, p: Principal = Depends(require("settings:manage"))):
    result = await p.repo("automations").update_one({"id": automation_id}, {"$set": await checked(p, body)})
    if not result.matched_count:
        not_found("Automatização")
    return {"ok": True}


@router.delete("/automations/{automation_id}")
async def delete_automation(automation_id: str, p: Principal = Depends(require("settings:manage"))):
    if not await p.repo("automations").remove({"id": automation_id}, p.user_id):
        not_found("Automatização")
    return {"ok": True}


def fits(rule, order, status_id) -> bool:
    if rule["trigger"] == "status" and rule.get("status_id") != status_id:
        return False
    if rule.get("min_total_cents") and cents(order.get("total")) < rule["min_total_cents"]:
        return False
    return not rule.get("modality") or order.get("delivery_required") is (rule["modality"] == "delivery")


def fill(text, order, name) -> str:
    return text.replace("{numero}", order["number"]).replace("{cliente}", name or "cliente").replace("{total}", f"{order.get('total') or 0:.2f} €".replace(".", ","))


async def run_automations(p, trigger, order, *, status_id=None, key=""):
    """Cada regra corre uma vez por acontecimento. As ações não voltam a disparar regras."""
    rules = await p.repo("automations").find({"trigger": trigger, "active": True}, limit=50)
    rules = [r for r in rules if fits(r, order, status_id)]
    if not rules:
        return
    from messages import queue_message
    from routes_orders import add_event, contact_name, notify
    customer = await p.repo("customers").find_one({"id": order.get("customer_id")}) if order.get("customer_id") else None
    name = (customer or {}).get("name") or contact_name(order.get("customer_contact"))
    for rule in rules:
        mark = f"auto:{rule['id']}:{key}"
        if mark in (order.get("automation_marks") or []):
            continue
        done = []
        for action in rule["actions"]:
            text = fill(action["text"], order, name)
            try:
                if action["kind"] == "task":
                    await p.repo("order_tasks").insert({"id": new_id(), "order_id": order["id"], "title": text[:160], "due": plus(today(p), action["days"]), "required": False,
                                                        "assignee_id": action["user_id"] or order.get("assignee_id"), "done": False, "created_at": now_iso(), "created_by": p.user_id})
                    done.append("tarefa criada")
                elif action["kind"] == "notify":
                    chiefs = {m["user_id"] for m in await tenant_members(p.tenant_id) if m["role"] in ("admin", "manager")}
                    await notify(p, {action["user_id"]} if action["user_id"] else chiefs, "status", f"{order['number']}: {text}", order)
                    done.append("equipa avisada")
                elif action["kind"] == "message":
                    await queue_message(p, order, "custom", f"{rule['id']}:{key}", text=text)
                    done.append("aviso ao cliente preparado")
                elif action["kind"] == "priority":
                    top = p.tenant["priorities"][-1]
                    await p.repo("orders").update_one({"id": order["id"]}, {"$set": {"priority_id": top["id"], "priority_rank": len(p.tenant["priorities"]) - 1}})
                    done.append(f"prioridade {top['name'].lower()}")
            except HTTPException as error:
                logging.warning("Automation action skipped: %s", error.detail)
        await p.repo("orders").update_one({"id": order["id"]}, {"$push": {"automation_marks": {"$each": [mark], "$slice": -40}}})
        await p.repo("automations").update_one({"id": rule["id"]}, {"$inc": {"runs": 1}, "$set": {"last_run": now_iso(), "last_order": order["number"]}})
        await add_event(p, order["id"], "automation", f"{rule['name']}: {', '.join(done) or 'sem efeito'}", origin="automation")
