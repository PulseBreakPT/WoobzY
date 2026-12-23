"""Examples for the standalone sandbox only, computed relative to the day of first use."""
from datetime import datetime, timedelta, timezone

from authz import current_principal
from commercial import cents
from core import day, db, fold, new_id, now_iso
from routes_commercial import create_quote
from routes_orders import OrderIn


async def populate_examples(tid):
    now = datetime.now(timezone.utc)
    owner = await db.users.find_one({"demo_owner": True})
    team = {"name": "Operações", "id": new_id(), "tenant_id": tid, "created_at": now.isoformat()}
    await db.teams.insert_one(team.copy())
    await db.users.update_many({}, {"$set": {"team_id": team["id"]}})
    location = {"id": new_id(), "name": "Armazém principal", "address": "Rua da Indústria 12, 8005-139 Faro"}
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
            if done or seq in (4, 6, 9):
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
    rows = await past_orders(tid, location, products, customers, owner, now)
    await operations_examples(owner, location, now)
    actor = await current_principal(await db.users.find_one({"user_id": owner["user_id"]}))
    seen = {n["id"] async for n in db.notifications.find({}, {"id": 1})}
    await care_examples(rows, location, products, actor)
    await relation_examples(owner)
    for old in rows:
        await db.orders.update_one({"id": old["id"]}, {"$set": {"updated_at": old["updated_at"]}})
    await db.notifications.delete_many({"id": {"$nin": list(seen)}})
    await db.order_events.update_many({"kind": {"$in": ["case", "payment_request", "approval"]}}, {"$set": {"at": (now - timedelta(minutes=30)).isoformat()}})


async def past_orders(tid, location, products, customers, owner, now):
    """Vendas já fechadas dos últimos meses: dão base às previsões, às comparações e às contas correntes."""
    from planning import plus
    first = await db.orders.find_one({"seq": 1})
    tenant = await db.tenants.find_one({"id": tid})
    closed = next(s for s in tenant["statuses"] if s["closed"] and "ancel" not in s["name"])
    products, customers = list(products.values()), list(customers.values())
    regular = {**{k: v for k, v in customers[0].items() if k != "_id"}, "id": new_id(), "name": "Restaurante Maré Alta", "email": "geral@marealta.example", "phone": "281 000 109", "tax_id": "500000109",
               "address": "Avenida da Ria 30, 8800-321 Tavira", "search": fold("Restaurante Maré Alta", "geral@marealta.example", "281 000 109", "500000109")}
    await db.customers.insert_one(dict(regular))
    customers.append(regular)
    # (há quantos dias, cliente, [(artigo, quantidade)], ficou por pagar, nota do cliente)
    plan = [(104, 8, [(0, 18)], 0, None), (96, 3, [(2, 6), (3, 4)], 0, 5), (90, 8, [(0, 20), (1, 2)], 0, None), (83, 1, [(1, 3)], 0, 4), (76, 8, [(0, 22)], 0, 5), (68, 5, [(3, 12), (0, 15)], 1, None),
            (62, 8, [(0, 20)], 0, 4), (55, 3, [(2, 5), (1, 2)], 0, 5), (48, 8, [(0, 24), (1, 3)], 0, 5), (41, 4, [(3, 6)], 0, None), (38, 5, [(2, 6), (1, 2)], 1, 4), (33, 2, [(1, 4), (3, 5)], 0, 5),
            (27, 3, [(2, 6), (3, 5)], 0, 4), (22, 1, [(1, 4)], 0, 5), (17, 4, [(3, 8), (1, 2)], 0, 2), (12, 5, [(3, 8), (2, 4)], 1, None), (8, 2, [(1, 3), (2, 3)], 0, 5)]
    rows, today = [], day("Europe/Lisbon", 0)
    for index, (ago, who, lines, unpaid, score) in enumerate(plan, 1):
        made, done = now - timedelta(days=ago), now - timedelta(days=max(1, ago - 2 - index % 3))
        items = []
        for which, qty in lines:
            product = products[which]
            items.append({"line_id": new_id(), "product_id": product["id"], "name": product["name"], "sku": product["sku"], "ean13": product["ean13"], "supplier_id": None, "qty": qty,
                          "unit_price": product["price"], "received_qty": qty, "delivered_qty": qty, "received_at": done.isoformat(), "received_on": done.date().isoformat()})
        total = round(sum(i["qty"] * i["unit_price"] for i in items), 2)
        row = {**{k: v for k, v in first.items() if k not in ("_id", "blocked", "blocked_reason", "automation_marks")}, "id": new_id(), "number": f"ANT-{index:04d}", "seq": -index, "title": "Reposição habitual",
               "reference": "", "customer_id": customers[who]["id"], "supplier_id": None, "items": items, "total": total, "assignee_id": owner["user_id"], "location_id": location["id"], "status_id": closed["id"],
               "is_closed": True, "closed_at": done.isoformat(), "search": fold(f"ANT-{index:04d}", "Reposição habitual", customers[who]["name"]), "created_at": made.isoformat(), "updated_at": done.isoformat(), "stage_entered_at": done.isoformat(), "due_date": plus(made.date().isoformat(), 4), "due_sort": plus(made.date().isoformat(), 4),
               "delivery_required": False, "delivery_completed": True, "delivered_at": done.isoformat(), "delivery_address": "", "paid_cents": 0 if unpaid else cents(total),
               "payment_movements": [] if unpaid else [{"id": new_id(), "kind": "payment", "amount_cents": cents(total), "method": "transfer", "reference": "Exemplo", "at": done.isoformat(), "by": owner["name"]}]}
        if score:
            row["review"] = {"score": score, "comment": "Chegou com duas caixas amolgadas." if score < 3 else "", "at": done.isoformat(), "by": "na área do cliente", "handled": score > 2}
        rows.append(row)
    await db.orders.insert_many(rows)
    from catalog_codes import internal_ean
    from inventory import empty_stock, next_stock
    code = internal_ean("demo:EMB-KRFT")
    stale = {**{k: v for k, v in products[0].items() if k != "_id"}, "id": new_id(), "name": "Saco kraft com asa, modelo antigo", "sku": "EMB-KRFT", "ean13": code, "price": 1.1,
             "search": fold("Saco kraft com asa, modelo antigo", "EMB-KRFT", code)}
    await db.products.insert_one(dict(stale))
    products.append(stale)
    await db.inventory.insert_one({**next_stock(empty_stock(stale["id"], location["id"]), {
        "request_id": "initial-example-" + stale["id"], "kind": "receive", "quantity": 340_000, "order_id": None, "line_id": None, "actor_id": owner["user_id"], "at": now.isoformat()}), "tenant_id": tid})
    for i, product in enumerate(products):
        changes = {"created_at": (now - timedelta(days=200 + i)).isoformat()}
        if i == 0:
            changes.update(price_tiers=[{"min_qty": 10, "price": round(product["price"] * .95, 2)}, {"min_qty": 50, "price": round(product["price"] * .88, 2)}], related=[products[1]["id"], products[4]["id"]])
        if i == 3:
            changes["promotions"] = [{"name": "Campanha do mês", "price": round(product["price"] * .85, 2), "from": plus(today, -3), "to": plus(today, 18)}]
        await db.products.update_one({"id": product["id"]}, {"$set": changes})
    for i, value in ((8, 412), (1, 156), (2, 238), (3, 95)):
        await db.customers.update_one({"id": customers[i]["id"]}, {"$set": {"points": value, "points_movements": [{"id": new_id(), "points": value, "reason": "Compras anteriores", "order_id": None, "at": (now - timedelta(days=9)).isoformat(), "by": owner["name"]}]}})
    return rows


async def care_examples(rows, location, products, actor):
    """Alternativas de fornecedor, uma reclamação, uma automatização e uma referência à espera."""
    from automation import Action, AutomationIn, create_automation
    from routes_care import CaseIn, open_case
    from routes_finance import PayRequestIn, ask_payment
    suppliers = [s async for s in db.suppliers.find({})]
    for i, product in enumerate(list(products.values())[:4]):
        product = await db.products.find_one({"id": product["id"]})
        other = next(s for s in suppliers[i % 5:] + suppliers if s["id"] != product["supplier_id"])
        await db.products.update_one({"id": product["id"]}, {"$set": {"sources": [
            {"supplier_id": product["supplier_id"], "ref": product["sku"], "cost": product["cost"], "min_qty": None, "lead_days": None},
            {"supplier_id": other["id"], "ref": "", "cost": round(product["cost"] * (.92, 1.06, .97, 1.1)[i], 2), "min_qty": (20, None, None, 5)[i], "lead_days": (3, 2, 6, 1)[i]}]}})
    costs = {x["id"]: x.get("cost") async for x in db.products.find({})}
    async for order in db.orders.find({}):
        await db.orders.update_one({"id": order["id"]}, {"$set": {"items": [{**i, "cost": costs.get(i["product_id"])} for i in order["items"]]}})
    poor = next(r for r in rows if (r.get("review") or {}).get("score") == 2)
    await open_case(CaseIn(kind="complaint", order_id=poor["id"], line_id=poor["items"][0]["line_id"], qty=2, cause="transporte", description="Duas caixas chegaram amolgadas. O cliente enviou fotografias."), actor)
    await create_automation(AutomationIn(name="Encomendas grandes", trigger="created", min_total_cents=30000, actions=[Action(kind="task", text="Ligar a {cliente} para confirmar {numero}", days=1), Action(kind="priority")]), actor)
    await create_automation(AutomationIn(name="Avaliação baixa", trigger="review_low", actions=[Action(kind="task", text="Falar com {cliente} sobre a avaliação", days=0)]), actor)
    owed = next(r for r in reversed(rows) if not r["paid_cents"])
    await ask_payment(owed["id"], PayRequestIn(method="multibanco", amount_cents=cents(owed["total"]), entity="12345", reference="123456789", days=5), actor)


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
    await set_rules(RulesIn(zones=[{"name": "Algarve", "match": ["Faro", "Loulé", "Olhão", "Portimão", "Tavira"], "fee_cents": 450, "free_over_cents": 15000}], loyalty=True), actor)
    actor = await current_principal(await db.users.find_one({"user_id": owner["user_id"]}))

    before = {o["seq"]: o async for o in db.orders.find({"seq": {"$gt": 0}}, {"_id": 0})}
    seen = {n["id"] async for n in db.notifications.find({}, {"id": 1})}
    today = day("Europe/Lisbon", 0)

    async def plan(seq, **data):
        order = await db.orders.find_one({"seq": seq})
        return await create_shipment(order["id"], ShipmentIn(expected_updated_at=order["updated_at"], **data), actor)

    driver = (await db.users.find_one({"name": "Tomás Reis"}) or owner)["user_id"]
    await plan(3, kind="delivery", date=today, start="14:00", end="16:00", assignee_id=driver, vehicle="Carrinha 1", instructions="Entregar na secretaria.")
    await plan(5, kind="delivery", date=today, start="16:00", end="18:00", assignee_id=driver, vehicle="Carrinha 1")
    for seq, start, end in ((9, "10:00", "12:00"), (6, "11:00", "13:00")):
        await plan(seq, kind="delivery", date=today, start=start, end=end, assignee_id=owner["user_id"], vehicle="Carrinha 2")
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


async def relation_examples(owner):
    """Pedidos por tratar, lista de espera, respostas do cliente, preços combinados, contactos e vales."""
    from routes_approvals import ApprovalIn, ask_client
    from routes_relations import MARKETING, CampaignIn, FollowIn, PriceGroups, Template, Templates, VoucherIn, create_campaign, create_follow, create_voucher, set_price_groups, set_templates
    from routes_requests import RequestIn, WaitIn, create_request, join_waitlist
    actor = await current_principal(await db.users.find_one({"user_id": owner["user_id"]}))
    who = {c["name"].split(" ")[0]: c async for c in db.customers.find({})}
    goods = {x["sku"] or x["name"]: x async for x in db.products.find({})}
    by_name = lambda text: next(x for x in goods.values() if text in x["name"])  # noqa: E731
    later = lambda n: day("Europe/Lisbon", n)  # noqa: E731
    tape, box, toner, gloves = by_name("Fita adesiva"), by_name("Caixa de cart"), by_name("Toner"), by_name("Luvas")

    helper = (await db.users.find_one({"name": "Inês Costa"}) or owner)["user_id"]
    for channel, name, text, reply, person in (
            ("whatsapp", "Café", "Bom dia! Preciso de 6 rolos de fita adesiva castanha, 40 caixas de cartão e 2 toners pretos até sexta-feira. Obrigada, Marta", 0, owner["user_id"]),
            ("email", "Oficina", "Boa tarde,\nPodem enviar orçamento para:\n- 25 pares de luvas de trabalho\n- 10 caixas de parafusos 4 x 40\n- 3 escadotes de alumínio", 1, helper),
            ("phone", "Farmácia", "Ligou a perguntar se temos etiquetas térmicas em rolo grande. Ficámos de confirmar o preço.", -1, owner["user_id"])):
        await create_request(RequestIn(channel=channel, customer_id=who[name]["id"], text=text, reply_by=later(reply), assignee_id=person), actor)
    await join_waitlist(WaitIn(product_id=toner["id"], qty=2, customer_id=who["Clínica"]["id"], note="Prefere a marca compatível"), actor)
    await join_waitlist(WaitIn(product_id=box["id"], qty=600, customer_id=who["Atelier"]["id"]), actor)

    # Um serviço por medida, com as perguntas que a empresa faz sempre.
    from routes_catalog import _clean
    from catalog_codes import internal_ean
    fields = await _clean(actor, "products", {"ean13": internal_ean("demo:PERSONAL"), "type": "service", "name": "Impressão personalizada em caixas", "price": 35, "vat_rate": 23, "category": "Personalização", "make_days": 3, "questions": [
        {"label": "Texto a imprimir", "type": "text", "required": True}, {"label": "Cor", "type": "choice", "options": ["Preto", "Verde", "Azul"], "required": True},
        {"label": "Largura (cm)", "type": "number"}, {"label": "Altura (cm)", "type": "number"}]})
    stamp = now_iso()
    await actor.repo("products").insert({"id": new_id(), **fields, "created_by": owner["user_id"], "created_at": stamp, "updated_at": stamp})

    order = await db.orders.find_one({"seq": 10})
    await ask_client(order["id"], ApprovalIn(kind="change", lines=[{"line_id": order["items"][0]["line_id"], "unit_price": .79}], due_date=later(16),
                                             note="Fazemos este preço se a entrega for depois.", expected_updated_at=order["updated_at"]), actor)
    await db.approvals.update_many({}, {"$set": {"created_at": (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()}})

    groups = (await set_price_groups(PriceGroups(groups=[{"name": "Revenda", "discount_pct": 8}, {"name": "Restauração", "prices": [{"product_id": tape["id"], "price": 1.05}]}]), actor))["groups"]
    year = later(0)[:4]
    consent = {"status": "granted", "purpose": MARKETING, "source": "Ao balcão", "at": (datetime.now(timezone.utc) - timedelta(days=60)).isoformat(), "by": owner["name"]}
    for key, changes in {"Café": {"price_group": groups[1]["id"], "dates": [{"label": "Aniversário da casa", "date": later(4), "yearly": True, "notice_days": 7}]},
                         "Restaurante": {"price_group": groups[1]["id"]}, "Oficina": {"price_group": groups[0]["id"]},
                         "Construções": {"is_company": True, "company_name": who["Construções"]["name"], "prices": [{"product_id": gloves["id"], "price": 2.05}], "contacts": [
                             {"name": "Rui Tavares", "phone": "912 000 201", "email": "", "role": "Encarregado de obra", "limit_cents": 25000},
                             {"name": "Helena Pires", "phone": "912 000 202", "email": "helena@pedrafirme.example", "role": "Direção", "approves": True}],
                             "dates": [{"label": "Renovação do contrato anual", "date": f"{int(year) + 1}-01-31", "yearly": True, "notice_days": 30}]}}.items():
        await db.customers.update_one({"id": who[key]["id"]}, {"$set": changes})
    for key in ("Café", "Restaurante", "Oficina", "Padaria", "Clínica"):
        await db.customers.update_one({"id": who[key]["id"]}, {"$set": {"consent_history": [consent]}})

    await set_templates(Templates(items=[Template(name="Agradecer a compra", text="Olá {nome}, obrigado pela sua encomenda {numero}. Se precisar de alguma coisa, é só dizer. {empresa}"),
                                         Template(name="Falta um dado", text="Olá {nome}, para avançarmos com a encomenda {numero} falta-nos confirmar um dado consigo. Pode ligar-nos? {empresa}"),
                                         Template(name="Boas-vindas", text="Bem-vindo, {cliente}! Guarde este contacto para as próximas encomendas. {empresa}")]), actor)
    actor = await current_principal(await db.users.find_one({"user_id": owner["user_id"]}))
    await create_follow(FollowIn(customer_id=who["Padaria"]["id"], text="Perguntar se as caixas maiores serviram", due=later(0)), actor)
    await create_follow(FollowIn(customer_id=who["Escola"]["id"], text="Combinar as compras do novo período", due=later(6)), actor)
    await create_campaign(CampaignIn(name="Boas festas", text="Olá {nome}, boas festas! Em janeiro voltamos com novidades. {empresa}", groups=[]), actor)
    await create_voucher(VoucherIn(amount_cents=5000, for_name="Ana Martins", method="card", expires_on=later(300), request_id="example-voucher-00001"), actor)
    quote = await db.quotes.find_one({"state": "draft"})
    await db.quotes.update_one({"id": quote["id"]}, {"$set": {"valid_until": later(3)}})
