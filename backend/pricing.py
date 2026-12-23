"""Preço de um artigo num dia e numa quantidade. O cliente paga sempre o mais baixo que se aplica."""


def promotion_on(product, today):
    live = [x for x in product.get("promotions") or [] if (not x.get("from") or x["from"] <= today) and (not x.get("to") or today <= x["to"])]
    return min(live, key=lambda x: x["price"]) if live else None


def deal_for(customer, groups) -> dict:
    """Preços combinados com o cliente e com o grupo a que pertence."""
    customer = customer or {}
    group = next((g for g in groups or [] if g["id"] == customer.get("price_group")), None) or {}
    return {"own": {x["product_id"]: x["price"] for x in customer.get("prices") or []}, "group": {x["product_id"]: x["price"] for x in group.get("prices") or []},
            "pct": group.get("discount_pct") or 0, "name": group.get("name") or ""}


def price_for(product, qty, today, deal=None) -> dict:
    """Devolve o preço unitário, o preço de tabela e o motivo da diferença."""
    base = round(float(product.get("price") or 0), 2)
    best, reason, label = base, "", ""
    for tier in product.get("price_tiers") or []:
        if qty >= tier["min_qty"] and tier["price"] < best:
            best, reason, label = tier["price"], "tier", f"Preço para {tier['min_qty']:g} ou mais"
    promo = promotion_on(product, today)
    if promo and promo["price"] < best:
        best, reason, label = promo["price"], "promotion", promo.get("name") or "Promoção"
    if deal:
        own, shared = deal["own"].get(product.get("id")), deal["group"].get(product.get("id"))
        if shared is None and deal["pct"]:
            shared = round(base * (100 - deal["pct"]) / 100 + 1e-9, 2)
        if shared is not None and shared < best:
            best, reason, label = shared, "group", f"Preço {deal['name']}"
        if own is not None and own < best:
            best, reason, label = own, "customer", "Preço deste cliente"
    return {"price": round(best, 2), "base": base, "reason": reason, "label": label}
