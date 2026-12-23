"""Vender depressa: balcão, artigos relacionados e pontos de fidelização."""
from collections import Counter
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from authz import Principal, not_found, require
from commercial import cents
from core import new_id, now_iso
from fulfil import add_credit, available, lines_of, parts, products_of, r3, save_order, settle_items, shift_line, stamp_reception, today
from planning import points_earned
from policy import approver, limit, policy
from pricing import deal_for, price_for
from routes_orders import ItemIn, OrderIn, _apply_status, _create_order, add_event, completion_problem, completion_statuses, decorate, load_order
from uow import atomic, stock_enabled

router = APIRouter(prefix="/api")
METHODS = {"cash": "numerário", "card": "cartão", "transfer": "transferência", "mbway": "MB Way", "multibanco": "Multibanco", "other": "outro meio", "credit": "crédito do cliente", "voucher": "vale", "account": "conta do cliente"}


class SaleLine(BaseModel):
    product_id: str = Field(max_length=64)
    qty: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)


class SaleIn(BaseModel):
    lines: list[SaleLine] = Field(min_length=1, max_length=100)
    customer_id: Optional[str] = Field(None, max_length=64)
    location_id: Optional[str] = Field(None, max_length=64)
    method: Literal["cash", "card", "transfer", "mbway", "multibanco", "other", "credit", "account"]
    discount_pct: float = Field(0, ge=0, le=100, allow_inf_nan=False)
    expected_total_cents: int = Field(ge=0, le=1_000_000_000_000)
    sell_without_stock: bool = False
    request_id: str = Field(min_length=16, max_length=64)
    voucher: str = Field("", max_length=12)


@router.post("/sales", status_code=201)
@atomic
async def sell(body: SaleIn, p: Principal = Depends(require("order:create"))):
    """Uma venda ao balcão nasce, é paga, sai do stock e fecha no mesmo passo. Se algo falhar, não fica nada a meio."""
    if not p.can("order:update"):
        raise HTTPException(403, "Vender ao balcão precisa de permissão para alterar encomendas.")
    previous = await p.repo("orders").find_one({"request_id": body.request_id, "created_by": p.user_id})
    if previous:
        return (await decorate(p, [previous]))[0]
    if len({x.product_id for x in body.lines}) != len(body.lines):
        raise HTTPException(422, "Junte as unidades do mesmo artigo numa só linha.")
    catalog = await products_of(p, [x.model_dump() for x in body.lines])
    customer = await p.repo("customers").find_one({"id": body.customer_id}) if body.customer_id else None
    if body.customer_id and not customer:
        not_found("Cliente")
    if body.method in ("credit", "account") and not customer:
        raise HTTPException(422, "Escolha o cliente para usar esta forma de pagamento.")
    if body.method == "account" and not customer.get("payment_terms_days") and not approver(p):
        raise HTTPException(403, "Este cliente não tem prazo de pagamento combinado. Peça a um gestor.")
    now, items, deal = today(p), [], deal_for(customer, p.tenant.get("price_groups"))
    for line in body.lines:
        product = catalog.get(line.product_id)
        if not product or product.get("discontinued"):
            raise HTTPException(422, "Um dos artigos já não está à venda. Atualize o catálogo.")
        items.append(ItemIn(product_id=product["id"], name=product["name"], sku=product.get("sku") or "", ean13=product.get("ean13") or "",
                            qty=line.qty, unit_price=price_for(product, line.qty, now, deal)["price"]))
    ceiling = limit(p, "discount_pct")
    if ceiling is not None and body.discount_pct > max(ceiling, float((customer or {}).get("discount_pct") or 0)):
        raise HTTPException(403, f"O seu limite de desconto é {ceiling:g}%. Peça a um gestor.")
    places = [x["id"] for x in p.tenant.get("locations", []) if not p.location_ids or not p._restricted() or x["id"] in p.location_ids]
    place = body.location_id or (places[0] if places else None)
    ranks = p.tenant["priorities"]
    created = await _create_order(OrderIn(
        title="Venda ao balcão", customer_id=body.customer_id, location_id=place, request_id=body.request_id, items=items, discount_pct=body.discount_pct,
        status_id=next(s["id"] for s in p.tenant["statuses"] if not s["closed"]), priority_id=ranks[min(1, len(ranks) - 1)]["id"],
        assignee_id=p.user_id, due_date=now, delivery_required=False), p)
    order = await load_order(p, created["id"])
    if (order.get("approval") or {}).get("state") == "pending":
        raise HTTPException(409, "Esta venda precisa de aprovação: " + " ".join(order["approval"]["reasons"]) + " Registe-a como encomenda.")
    total = cents(order["total"])
    if total != body.expected_total_cents:
        raise HTTPException(409, f"O preço de um artigo mudou. O total certo é {order['total']:.2f} €.".replace(".", ",", 1))
    lines, missing = lines_of(order), 0
    for line in lines:
        product = catalog.get(line.get("product_id"))
        if not line.get("service"):
            free = 0
            if stock_enabled() and place and parts(product):
                free = min(line["qty"], await available(p, product, place))
                if free < line["qty"] and not body.sell_without_stock:
                    raise HTTPException(409, f"{line['name']}: só há {free:g} em stock. Confirme a contagem ou venda na mesma.")
            if free:
                await shift_line(p, order, line, free, 0, from_stock=True, product=product, note="Venda ao balcão")
            if free < line["qty"]:
                missing += bool(stock_enabled() and place and parts(product))
                await shift_line(p, order, line, line["qty"], 0, product=product, note="Venda sem stock registado")
            stamp_reception(p, line, 0)
        await shift_line(p, order, line, line["qty"], line["qty"], product=product, note="Venda ao balcão")
    changes, push = {**settle_items(order, lines), "counter_sale": True}, {}
    if total and body.voucher.strip():
        from routes_relations import take_voucher
        gift, code = await take_voucher(p, body.voucher, total, order)
        order = await save_order(p, order, {"paid_cents": gift, "voucher_cents": gift}, scope=False, push={"payment_movements": {
            "id": new_id(), "kind": "payment", "purpose": "standard", "amount_cents": gift, "method": "voucher", "reference": "Vale " + code, "at": now_iso(), "by": p.name}})
        total -= gift
    if total and body.method != "account":
        if body.method == "credit":
            await add_credit(p, body.customer_id, -total, f"Usado em {order['number']}", order["id"])
        changes["paid_cents"] = order.get("paid_cents", 0) + total
        push["payment_movements"] = {"id": new_id(), "kind": "payment", "purpose": "standard", "amount_cents": total, "method": body.method,
                                     "reference": "Venda ao balcão", "at": now_iso(), "by": p.name}
    order = await save_order(p, order, changes, push=push, scope=False)
    await add_event(p, order["id"], "sale", f"Venda ao balcão · {METHODS[body.method]}" + (f" · {missing} artigo(s) sem stock registado" if missing else ""), origin="sale")
    final = completion_statuses(p.tenant)
    if final and not completion_problem(order):
        pickup = next((s for s in final if "levant" in s["name"].casefold()), final[0])
        return await _apply_status(p, order, pickup, origin="sale")
    return (await decorate(p, [order]))[0]


@router.get("/sales/related")
async def related(ids: str = Query(max_length=1300), p: Principal = Depends(require("catalog:read"))):
    """O que costuma sair na mesma encomenda, com as sugestões escolhidas na ficha à frente."""
    chosen = [x for x in ids.split(",") if x][:20]
    manual = []
    for row in await p.repo("products").find({"id": {"$in": chosen}}, projection={"related": 1}, limit=20):
        manual += row.get("related") or []
    together = Counter()
    if p.can("order:read"):
        rows = await p.repo("orders").find({"$and": [p.order_scope(), {"items.product_id": {"$in": chosen}, "cancellation": {"$exists": False}}]},
                                           sort=[("created_at", -1)], limit=500, projection={"items.product_id": 1})
        for row in rows:
            together.update({i["product_id"] for i in row.get("items") or [] if i.get("product_id")} - set(chosen))
    order = list(dict.fromkeys([x for x in manual if x not in chosen] + [key for key, _ in together.most_common(12)]))
    found = {r["id"]: r for r in await p.repo("products").find({"id": {"$in": order}, "discontinued": {"$ne": True}}, limit=40)}
    now = today(p)
    return {"items": [{"id": key, "name": found[key]["name"], **price_for(found[key], 1, now), "times": together.get(key, 0), "manual": key in manual}
                      for key in order if key in found][:4]}


# Pontos ------------------------------------------------------------------------------------------
async def settle_points(p, order_id):
    """Acerta os pontos desta encomenda com o que ela vale agora: concluir soma, reabrir ou devolver retira."""
    rule = policy(p.tenant)
    if not rule["loyalty"]:
        return
    order = await p.repo("orders").find_one({"id": order_id})
    customer = await p.repo("customers").find_one({"id": order["customer_id"]}) if order and order.get("customer_id") else None
    if not customer:
        return
    given = order.get("points") or 0
    delta = points_earned(order, rule["points_per_euro"]) - given
    if delta:
        await p.repo("orders").update_one({"id": order_id}, {"$set": {"points": given + delta}})
        await move_points(p, customer, delta, f"{'Compra' if delta > 0 else 'Acerto'} {order['number']}", order_id)


async def move_points(p, customer, delta, reason, order_id=None):
    await p.repo("customers").update_one({"id": customer["id"]}, {"$inc": {"points": delta}, "$push": {"points_movements": {
        "$each": [{"id": new_id(), "points": delta, "reason": reason, "order_id": order_id, "at": now_iso(), "by": p.name}], "$slice": -200}}})


class RedeemIn(BaseModel):
    points: int = Field(ge=1, le=100_000_000)
    expected_points: int


@router.post("/customers/{customer_id}/redeem")
@atomic
async def redeem(customer_id: str, body: RedeemIn, p: Principal = Depends(require("order:update"))):
    """Os pontos passam a crédito, que já se usa como pagamento em qualquer encomenda."""
    rule = policy(p.tenant)
    customer = await p.repo("customers").find_one({"id": customer_id})
    if not customer:
        not_found("Cliente")
    balance = customer.get("points") or 0
    if not rule["loyalty"]:
        raise HTTPException(409, "Os pontos estão desligados nas regras da empresa.")
    if balance != body.expected_points:
        raise HTTPException(409, "O saldo de pontos mudou. Atualize a página.")
    if body.points < rule["points_minimum"] or body.points > balance:
        raise HTTPException(422, f"Pode trocar entre {rule['points_minimum']} e {balance} pontos.")
    value = int(body.points * rule["point_value_cents"])
    if not value:
        raise HTTPException(422, "Estes pontos ainda não chegam a um cêntimo.")
    await add_credit(p, customer_id, value, f"Troca de {body.points} pontos")
    await move_points(p, customer, -body.points, "Trocados por crédito")
    return {"ok": True, "credit_cents": value, "points": r3(balance - body.points)}


@router.get("/loyalty")
async def loyalty(p: Principal = Depends(require("catalog:read"))):
    rule = policy(p.tenant)
    rows = await p.repo("customers").find({"points": {"$gt": 0}, "archived": {"$ne": True}}, sort=[("points", -1)], limit=200)
    return {"enabled": rule["loyalty"], "points_per_euro": rule["points_per_euro"], "point_value_cents": rule["point_value_cents"], "minimum": rule["points_minimum"],
            "liability_cents": int(sum(r["points"] for r in rows) * rule["point_value_cents"]),
            "items": [{"id": r["id"], "name": r["name"], "points": r["points"], "value_cents": int(r["points"] * rule["point_value_cents"]),
                       "last": (r.get("points_movements") or [{}])[-1].get("at")} for r in rows]}
