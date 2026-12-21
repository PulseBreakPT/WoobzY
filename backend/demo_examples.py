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
            item.update(line_id=new_id(), sku=product["sku"], ean13="", supplier_id=product["supplier_id"])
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
