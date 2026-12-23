"""Examples for the standalone sandbox only, computed relative to the day of first use."""
from datetime import datetime, timedelta, timezone

from authz import current_principal
from commercial import cents
from core import day, db, new_id
from routes_commercial import create_quote
from routes_orders import OrderIn


async def populate_examples(tid):
    now = datetime.now(timezone.utc)
    owner = await db.users.find_one({"demo_owner": True})
    team = {"name": "Operações", "id": new_id(), "tenant_id": tid, "created_at": now.isoformat()}
    await db.teams.insert_one(team.copy())
    await db.users.update_many({}, {"$set": {"team_id": team["id"]}})
    location = {"id": new_id(), "name": "Armazém principal", "address": ""}
    await db.tenants.update_one({"id": tid}, {"$set": {"locations": [location]}})
    names = {u["user_id"]: u["name"] async for u in db.users.find({})}
    products = {p["id"]: p async for p in db.products.find({})}
    customers = {c["id"]: c async for c in db.customers.find({})}
    async for order in db.orders.find({}):
        seq = order["seq"]
        done = order["is_closed"]
        delivery = seq in (3, 5, 6, 9, 12, 14)
        # Keep creation, receipt, payment and completion in chronological order.
        updated = (datetime.fromisoformat(order["closed_at"]) if done else
                   now - timedelta(hours=5 * seq if seq < 10 else 90 + seq))
        created = (updated - timedelta(days=2 + seq % 4)).isoformat()
        stamp = updated.isoformat()
        worker = order["assignee_id"] or owner["user_id"]
        changes = {
            "created_at": created, "stage_entered_at": stamp, "updated_at": stamp, "location_id": location["id"],
            "delivery_required": delivery, "delivery_completed": done, "delivered_at": stamp if done else None,
            "delivery_address": customers[order["customer_id"]]["address"] if delivery else "",
        }
        items = order["items"]
        for item in items:
            product = products[item["product_id"]]
            item.update(line_id=new_id(), sku=product["sku"], ean13=product["ean13"], supplier_id=product["supplier_id"])
            if done or seq == 4:
                item.update(received_qty=item["qty"], delivered_qty=item["qty"] if done else 0,
                            received_at=stamp, received_on=stamp[:10], supplier_due=order["due_date"])
            elif seq == 1:
                item.update(received_qty=item["qty"] // 2, delivered_qty=item["qty"] // 4)
        changes["items"] = items
        message = "Responsável e prazo revistos"
        if seq == 1:
            message = "Levantamento parcial registado"
        if seq == 2:
            message = "Falta confirmar a disponibilidade do toner com o fornecedor."
            changes.update(blocked=True, blocked_reason=message)
        if done or seq == 3:
            amount = cents(order["total"]) if done else 5000
            changes.update(paid_cents=amount, payment_movements=[{
                "id": new_id(), "kind": "payment", "amount_cents": amount, "method": "card",
                "reference": "Exemplo", "at": stamp, "by": names[worker],
            }])
            message = "Entrega e pagamento concluídos" if done else "Sinal de 50,00 € registado"
        await db.orders.update_one({"id": order["id"]}, {"$set": changes})
        await db.order_events.update_one({"order_id": order["id"]}, {"$set": {"at": created}})
        await db.order_events.insert_one({"tenant_id": tid, "id": new_id(), "order_id": order["id"],
                                          "kind": "updated", "text": message, "user_id": worker,
                                          "user_name": names[worker], "at": stamp})
    from inventory import empty_stock, next_stock
    for i, product in enumerate(products.values()):
        quantity = (2 + i * 5) * 1000
        example = next_stock(empty_stock(product["id"], location["id"]), {
            "request_id": "initial-example-" + product["id"], "kind": "receive", "quantity": quantity,
            "order_id": None, "line_id": None, "actor_id": owner["user_id"], "at": now.isoformat(),
        })
        await db.inventory.insert_one({**example, "tenant_id": tid})

    actor = await current_principal(owner)
    for seq, title, qty in [(1, "Caixas para a nova coleção", 80), (5, "Luvas para a equipa de montagem", 30)]:
        order = await db.orders.find_one({"seq": seq})
        product = products[order["items"][0]["product_id"]]
        await create_quote(OrderIn(
            title=title, customer_id=order["customer_id"], assignee_id=owner["user_id"],
            status_id=actor.tenant["statuses"][0]["id"], priority_id=actor.tenant["priorities"][1]["id"],
            due_date=day("Europe/Lisbon", seq + 3),
            items=[{"product_id": product["id"], "name": product["name"], "sku": product["sku"],
                    "supplier_id": product["supplier_id"], "qty": qty, "unit_price": product["price"]}],
        ), actor)
    await operations_examples(owner, location, now)


async def operations_examples(owner, location, now):
    """Custos, zonas, entregas, compras e tarefas: o suficiente para cada módulo abrir com trabalho à vista."""
    from routes_flow import TaskIn, add_task
    from routes_people import RulesIn, set_rules
    from routes_purchasing import PurchaseIn, PurchaseAction, act, create_purchase
    from routes_shipments import ShipmentIn, StateIn, change_state, create_shipment

    margins = (.55, .5, .6, .7, .62, .68, .52, .58, .6, .64)
    categories = ("Embalagem", "Embalagem", "Consumíveis", "Consumíveis", "Embalagem", "Armazém", "Proteção", "Ferragens", "Embalagem", "Consumíveis")
    products = [p async for p in db.products.find({})]
    for i, product in enumerate(products):
        await db.products.update_one({"id": product["id"]}, {"$set": {
            "cost": round(product["price"] / 1.23 * margins[i % 10], 2), "vat_rate": 23, "category": categories[i % 10],
            "min_stock": 10 if i % 2 == 0 else None, "target_stock": 40 if i % 2 == 0 else None}})
    for i, supplier in enumerate([s async for s in db.suppliers.find({})]):
        await db.suppliers.update_one({"id": supplier["id"]}, {"$set": {
            "lead_days": (3, 2, 4, 5, 7)[i % 5], "min_order_cents": (0, 10000, 5000, 0, 15000)[i % 5], "shipping_cents": (0, 950, 600, 0, 1200)[i % 5]}})
    for i, customer in enumerate([c async for c in db.customers.find({})]):
        changes = {"addresses": [{"label": "Principal", "address": customer["address"], "instructions": "", "primary": True}]}
        if i == 5:
            changes.update(payment_terms_days=30, credit_limit_cents=150000, discount_pct=5)
        await db.customers.update_one({"id": customer["id"]}, {"$set": changes})
    actor = await current_principal(owner)
    await set_rules(RulesIn(zones=[{"name": "Algarve", "match": ["Faro", "Loulé", "Olhão", "Portimão", "Tavira"], "fee_cents": 450, "free_over_cents": 15000}]), actor)
    actor = await current_principal(await db.users.find_one({"user_id": owner["user_id"]}))

    before = {o["seq"]: o async for o in db.orders.find({}, {"_id": 0})}
    seen = {n["id"] async for n in db.notifications.find({}, {"id": 1})}
    today = day("Europe/Lisbon", 0)

    async def plan(seq, **data):
        order = await db.orders.find_one({"seq": seq})
        return await create_shipment(order["id"], ShipmentIn(expected_updated_at=order["updated_at"], **data), actor)

    driver = (await db.users.find_one({"name": "Tomás Reis"}) or owner)["user_id"]
    await plan(3, kind="delivery", date=today, start="14:00", end="16:00", assignee_id=driver, vehicle="Carrinha 1", instructions="Entregar na secretaria.")
    await plan(6, kind="delivery", date=today, start="16:00", end="18:00", assignee_id=driver, vehicle="Carrinha 1")
    pickup = await plan(4, kind="pickup", date=today)
    await change_state(pickup["id"], StateIn(state="ready", expected_updated_at=pickup["updated_at"]), actor)

    order = before[5]
    line = order["items"][0]
    purchase = await create_purchase(PurchaseIn(supplier_id=line["supplier_id"], location_id=location["id"], request_id="example-purchase-0001",
        lines=[{"product_id": line["product_id"], "name": line["name"], "ref": line["sku"], "qty": line["qty"], "cost": 1,
                "allocations": [{"order_id": order["id"], "line_id": line["line_id"], "qty": line["qty"]}]}]), actor)
    await act(purchase["id"], PurchaseAction(action="send", expected_updated_at=purchase["updated_at"]), actor)
    await add_task(before[1]["id"], TaskIn(title="Confirmar as medidas das caixas com o cliente", due=day("Europe/Lisbon", 1), assignee_id=owner["user_id"]), actor)
    # Os exemplos não contam como atividade de hoje.
    for old in before.values():
        await db.orders.update_one({"id": old["id"]}, {"$set": {"updated_at": old["updated_at"]}})
    await db.notifications.delete_many({"id": {"$nin": list(seen)}})
    await db.order_events.update_many({"kind": {"$in": ["shipment", "purchase", "task"]}}, {"$set": {"at": (now - timedelta(minutes=30)).isoformat()}})
