"""Preço de um artigo num dia e numa quantidade. O cliente paga sempre o mais baixo que se aplica."""


def promotion_on(product, today):
    live = [x for x in product.get("promotions") or [] if (not x.get("from") or x["from"] <= today) and (not x.get("to") or today <= x["to"])]
    return min(live, key=lambda x: x["price"]) if live else None


def price_for(product, qty, today) -> dict:
    """Devolve o preço unitário, o preço de tabela e o motivo da diferença."""
    base = round(float(product.get("price") or 0), 2)
    best, reason, label = base, "", ""
    for tier in product.get("price_tiers") or []:
        if qty >= tier["min_qty"] and tier["price"] < best:
            best, reason, label = tier["price"], "tier", f"Preço para {tier['min_qty']:g} ou mais"
    promo = promotion_on(product, today)
    if promo and promo["price"] < best:
        best, reason, label = promo["price"], "promotion", promo.get("name") or "Promoção"
    return {"price": round(best, 2), "base": base, "reason": reason, "label": label}
