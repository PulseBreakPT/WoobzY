"""Dados de demonstração fictícios, marcados com `demo` para poderem ser removidos nas definições."""

from datetime import datetime, timedelta, timezone

from catalog_codes import internal_ean
from core import NO_DUE, day, db, fold, new_id, now_iso

CUSTOMERS = [
    ("Padaria Flor do Trigo, Lda.", "encomendas@flordotrigo.example", "210 000 101", "500000101", "Rua do Forno 12, Setúbal"),
    ("Oficina Motor Vivo", "geral@motorvivo.example", "220 000 102", "500000102", "Zona Industrial, Lote 8, Maia"),
    ("Clínica Sorriso Claro", "compras@sorrisoclaro.example", "239 000 103", "500000103", "Av. Central 204, Coimbra"),
    ("Café Central da Praça", "cafe@centraldapraca.example", "266 000 104", "500000104", "Praça do Giraldo 3, Évora"),
    ("Atelier Linha & Agulha", "ola@linhaeagulha.example", "253 000 105", "500000105", "Rua das Flores 45, Braga"),
    ("Construções Pedra Firme, S.A.", "obras@pedrafirme.example", "244 000 106", "500000106", "Estrada Nacional 1, km 112, Leiria"),
    ("Farmácia do Rossio", "farmacia@rossio.example", "232 000 107", "500000107", "Largo do Rossio 9, Viseu"),
    ("Escola de Música Clave de Sol", "secretaria@clavedesol.example", "289 000 108", "500000108", "Rua da Escola 21, Loulé"),
]
SUPPLIERS = [
    ("Distribuidora Atlântico", "Marta Nogueira", "comercial@atlantico.example", "210 000 201"),
    ("Embalagens Tejo", "Rui Carvalho", "vendas@embalagenstejo.example", "219 000 202"),
    ("Papelaria Ibérica", "Sofia Antunes", "pedidos@papelariaiberica.example", "220 000 203"),
    ("Ferragens do Norte", "Paulo Teixeira", "apoio@ferragensnorte.example", "253 000 204"),
    ("Frio & Gelo Logística", "Inês Matos", "operacoes@frioegelo.example", "234 000 205"),
]
PRODUCTS = [
    ("Caixa de cartão 40 × 30 × 20 cm", "EMB-4030", "un", 0.85, 1), ("Fita adesiva castanha 48 mm", "EMB-FT48", "rolo", 1.20, 1),
    ("Etiquetas térmicas 100 × 50 mm", "ETQ-1050", "rolo", 4.90, 2), ("Papel A4 80 g (resma)", "PAP-A480", "resma", 3.75, 2),
    ("Filme extensível 500 mm", "EMB-FE50", "rolo", 6.40, 1), ("Palete de madeira 120 × 80 cm", "LOG-PAL1", "un", 11.50, 0),
    ("Luvas de trabalho (par)", "EPI-LUV2", "par", 2.30, 3), ("Parafusos 4 × 40 mm (cx. 200)", "FER-P440", "cx", 5.60, 3),
    ("Saco isotérmico 30 L", "FRI-S030", "un", 7.80, 4), ("Toner preto compatível", "IMP-TNPB", "un", 24.00, 2),
]
# título, cliente, fornecedor, artigos (índice, quantidade), dias até ao prazo, etapa (0-1), prioridade, fechada
ORDERS = [
    ("Reposição de embalagens para a campanha de inverno", 0, 1, [(0, 400), (1, 24)], -3, 0.6, 3, False),
    ("Etiquetas e consumíveis de impressão", 2, 2, [(2, 12), (9, 2)], -1, 0.4, 2, False),
    ("Material de escritório do trimestre", 7, 2, [(3, 40), (9, 1)], 0, 0.2, 1, False),
    ("Paletes para expedição semanal", 5, 0, [(5, 30)], 0, 0.8, 2, False),
    ("Equipamento de proteção para a equipa de obra", 5, 3, [(6, 60), (7, 15)], 1, 0.4, 2, False),
    ("Sacos isotérmicos para entregas ao domicílio", 3, 4, [(8, 25)], 2, 0.2, 1, False),
    ("Caixas personalizadas com logótipo", 4, 1, [(0, 250), (4, 6)], 4, 0.0, 1, False),
    ("Ferragens para montagem de bancadas", 1, 3, [(7, 20), (6, 10)], 6, 0.6, 0, False),
    ("Reforço de filme extensível", 0, 1, [(4, 18)], 9, 0.0, 0, False),
    ("Kit de embalagem para loja online", 4, 1, [(0, 120), (1, 12), (2, 4)], 13, 0.2, 1, False),
    ("Resmas de papel para a secretaria", 7, 2, [(3, 25)], None, 0.0, 0, False),
    ("Consumíveis de balcão", 6, 2, [(2, 6), (3, 10)], -6, 1.0, 1, True),
    ("Paletes e filme para armazém", 5, 0, [(5, 20), (4, 10)], -9, 1.0, 2, True),
    ("Luvas e parafusos para a oficina", 1, 3, [(6, 30), (7, 8)], -12, 1.0, 1, True),
]


async def seed_demo(tenant: dict, user: dict):
    tid, uid, now = tenant["id"], user["user_id"], now_iso()
    base = {"tenant_id": tid, "demo": True, "created_by": uid, "created_at": now, "updated_at": now}
    customers = [{**base, "id": new_id(), "name": n, "email": e, "phone": ph, "tax_id": nif, "address": addr,
                  "notes": "", "search": fold(n, e, ph, nif, addr)} for n, e, ph, nif, addr in CUSTOMERS]
    suppliers = [{**base, "id": new_id(), "name": n, "contact_person": c, "email": e, "phone": ph, "tax_id": "",
                  "address": "", "notes": "", "search": fold(n, c, e, ph)} for n, c, e, ph in SUPPLIERS]
    products = [{**base, "id": new_id(), "name": n, "sku": sku, "unit": unit, "price": price, "notes": "",
                 "supplier_id": suppliers[s]["id"], "search": fold(n, sku, unit)} for n, sku, unit, price, s in PRODUCTS]
    for product in products:
        product["ean13"] = internal_ean(f"demo:{product['sku'] or product['name']}")
        product["search"] += " " + product["ean13"]
    open_statuses = [s for s in tenant["statuses"] if not s["closed"]]
    closed_status = next(s for s in tenant["statuses"] if s["closed"])
    priorities = tenant["priorities"]
    orders, events = [], []
    for index, (title, c, s, lines, due, stage, prio, closed) in enumerate(ORDERS, start=1):
        status = closed_status if closed else open_statuses[min(len(open_statuses) - 1, round(stage * (len(open_statuses) - 1)))]
        rank = min(prio, len(priorities) - 1)
        items = [{"product_id": products[i]["id"], "name": products[i]["name"], "qty": q,
                  "unit_price": products[i]["price"]} for i, q in lines]
        due_date = day(tenant["timezone"], due) if due is not None else None
        created = (datetime.now(timezone.utc) - timedelta(days=16 - index, hours=index)).isoformat()
        number = f"{tenant['prefix']}-{index:04d}"
        order = {**base, "id": new_id(), "seq": index, "number": number, "title": title,
                 "customer_id": customers[c]["id"], "supplier_id": suppliers[s]["id"], "reference": f"REF-{2400 + index}",
                 "items": items, "total": round(sum(i["qty"] * i["unit_price"] for i in items), 2),
                 "status_id": status["id"], "is_closed": closed, "priority_id": priorities[rank]["id"],
                 "priority_rank": rank, "assignee_id": uid if index % 3 else None, "due_date": due_date,
                 "due_sort": due_date or NO_DUE, "notes": "", "custom": {}, "created_at": created,
                 "updated_at": created, "closed_at": day(tenant["timezone"], due) + "T12:00:00+00:00" if closed else None,
                 "search": fold(number, title, f"REF-{2400 + index}", customers[c]["name"], suppliers[s]["name"])}
        orders.append(order)
        events.append({"tenant_id": tid, "id": new_id(), "order_id": order["id"], "kind": "created",
                       "text": "Encomenda criada (dados de demonstração)", "user_id": uid,
                       "user_name": user.get("name", ""), "at": created})
    await db.customers.insert_many(customers)
    await db.suppliers.insert_many(suppliers)
    await db.products.insert_many(products)
    await db.orders.insert_many(orders)
    await db.order_events.insert_many(events)
    await db.tenants.update_one({"id": tid}, {"$set": {"has_demo": True, "order_seq": len(ORDERS)}})
