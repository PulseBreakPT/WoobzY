"""Campos comerciais das fichas. Só entram quando são enviados: uma edição simples não apaga regras."""
from fastapi import HTTPException

from authz import not_found, tenant_members
from core import valid_date


def bad(text):
    raise HTTPException(422, text)


def number(value, label, *, low=0, high=1e9, digits=2, whole=False):
    if value is None or value == "":
        return None
    if isinstance(value, bool):
        bad(f"{label}: indique um número válido.")
    try:
        result = float(str(value).replace(",", "."))
    except ValueError:
        bad(f"{label}: indique um número válido.")
    if not low <= result <= high or (whole and result != int(result)):
        bad(f"{label}: indique um número entre {low:g} e {high:g}.")
    return int(result) if whole else round(result, digits)


def words(value, limit, label):
    if value is None:
        return ""
    if not isinstance(value, str) or len(value) > limit:
        bad(f"{label}: texto inválido ou demasiado longo.")
    return " ".join(value.split())


def rows(value, limit, label):
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > limit or not all(isinstance(x, dict) for x in value):
        bad(f"{label}: pode indicar até {limit}.")
    return value


def customer_fields(body, doc):
    if "addresses" in body:
        out = []
        for row in rows(body["addresses"], 20, "Moradas"):
            address = words(row.get("address"), 300, "Morada")
            if address:
                out.append({"label": words(row.get("label"), 40, "Nome da morada") or "Morada", "address": address,
                            "instructions": words(row.get("instructions"), 300, "Instruções"), "primary": row.get("primary") is True})
        if out and not any(x["primary"] for x in out):
            out[0]["primary"] = True
        first = next((x for x in out if x["primary"]), None)
        for row in out:
            row["primary"] = row is first
        doc["addresses"] = out
        if first:
            doc["address"] = first["address"][:200]
    for key, label, high in (("payment_terms_days", "Prazo de pagamento", 180), ("deposit_pct", "Sinal", 100)):
        if key in body:
            doc[key] = number(body[key], label, high=high, whole=True)
    if "credit_limit_cents" in body:
        doc["credit_limit_cents"] = number(body["credit_limit_cents"], "Limite de crédito", high=1e12, whole=True)
    if "discount_pct" in body:
        doc["discount_pct"] = number(body["discount_pct"], "Desconto", high=100)
    if "price_group" in body:
        doc["price_group"] = words(body["price_group"], 64, "Grupo de preços") or None
    if "referred_by" in body:
        doc["referred_by"] = words(body["referred_by"], 64, "Recomendado por") or None
    if "prices" in body:
        out = []
        for row in rows(body["prices"], 200, "Preços deste cliente"):
            price = number(row.get("price"), "Preço do cliente")
            if price is None or not row.get("product_id"):
                bad("Cada preço do cliente precisa do artigo e do valor.")
            out.append({"product_id": words(row["product_id"], 64, "Artigo"), "price": price})
        doc["prices"] = out
    if "dates" in body:
        out = []
        for row in rows(body["dates"], 20, "Datas importantes"):
            label = words(row.get("label"), 60, "Nome da data")
            if not label or not valid_date(row.get("date")):
                bad("Cada data importante precisa de nome e de dia.")
            out.append({"label": label, "date": row["date"], "yearly": row.get("yearly") is True, "notice_days": number(row.get("notice_days"), "Avisar antes", high=90, whole=True) or 0})
        if len({x["label"].casefold() for x in out}) != len(out):
            bad("Há datas com o mesmo nome.")
        doc["dates"] = out
    if "preferences" in body:
        raw = body["preferences"] or {}
        if not isinstance(raw, dict):
            bad("Preferências inválidas.")
        channel, way = raw.get("channel") or "", raw.get("modality") or ""
        if channel not in ("", "email", "sms", "phone", "none") or way not in ("", "delivery", "pickup"):
            bad("Preferências inválidas.")
        doc["preferences"] = {"channel": channel, "modality": way, "hours": words(raw.get("hours"), 80, "Horário")}


def supplier_fields(body, doc):
    if "lead_days" in body:
        doc["lead_days"] = number(body["lead_days"], "Prazo habitual", high=365, whole=True)
    for key, label in (("min_order_cents", "Encomenda mínima"), ("shipping_cents", "Portes")):
        if key in body:
            doc[key] = number(body[key], label, high=1e12, whole=True)
    if "closures" in body:
        out = []
        for row in rows(body["closures"], 30, "Períodos de fecho"):
            if not valid_date(row.get("from")) or not valid_date(row.get("to")) or row["from"] > row["to"]:
                bad("Indique o início e o fim de cada período de fecho.")
            out.append({"from": row["from"], "to": row["to"]})
        doc["closures"] = sorted(out, key=lambda x: x["from"])


async def product_fields(p, body, doc, own_id=None):
    if "price_tiers" in body:
        out = []
        for row in rows(body["price_tiers"], 10, "Preços por quantidade"):
            qty, price = number(row.get("min_qty"), "Quantidade", low=0.001, high=1_000_000, digits=3), number(row.get("price"), "Preço")
            if qty is None or price is None:
                bad("Cada preço por quantidade precisa da quantidade e do preço.")
            out.append({"min_qty": qty, "price": price})
        if len({x["min_qty"] for x in out}) != len(out):
            bad("Há quantidades repetidas nos preços por quantidade.")
        doc["price_tiers"] = sorted(out, key=lambda x: x["min_qty"])
    if "promotions" in body:
        out = []
        for row in rows(body["promotions"], 20, "Promoções"):
            price, start, end = number(row.get("price"), "Preço da promoção"), row.get("from") or None, row.get("to") or None
            if price is None or any(x and not valid_date(x) for x in (start, end)) or (start and end and start > end):
                bad("Cada promoção precisa do preço e de datas certas.")
            out.append({"name": words(row.get("name"), 60, "Nome da promoção"), "price": price, "from": start, "to": end})
        doc["promotions"] = sorted(out, key=lambda x: (x["from"] or "", x["to"] or "9999"))
    if "questions" in body:
        out = []
        for row in rows(body["questions"], 12, "Perguntas"):
            label, kind = words(row.get("label"), 60, "Pergunta"), row.get("type") or "text"
            options = [words(x, 60, "Opção") for x in row.get("options") or []] if isinstance(row.get("options") or [], list) else None
            if not label or kind not in ("text", "number", "choice") or options is None or len(options) > 30:
                bad("Cada pergunta precisa do nome e do tipo de resposta.")
            options = list(dict.fromkeys(x for x in options if x))
            if kind == "choice" and len(options) < 2:
                bad(f"«{label}»: indique pelo menos duas opções.")
            out.append({"label": label, "type": kind, "options": options if kind == "choice" else [], "required": row.get("required") is True})
        if len({x["label"].casefold() for x in out}) != len(out):
            bad("Há perguntas repetidas.")
        doc["questions"] = out
    if "make_days" in body:
        doc["make_days"] = number(body["make_days"], "Dias para fazer", high=365, whole=True)
    if "warranty_months" in body:
        doc["warranty_months"] = number(body["warranty_months"], "Garantia", high=600, whole=True)
    if "related" in body:
        ids = body["related"] or []
        if not isinstance(ids, list) or len(ids) > 12 or not all(isinstance(x, str) for x in ids):
            bad("Pode sugerir até 12 artigos.")
        ids = [x for x in dict.fromkeys(ids) if x and x != own_id]
        if len(await p.repo("products").find({"id": {"$in": ids}}, projection={"id": 1}, limit=20)) != len(ids):
            not_found("Produto")
        doc["related"] = ids
    if "cost" in body:
        doc["cost"] = number(body["cost"], "Custo", digits=4)
    if "vat_rate" in body:
        doc["vat_rate"] = number(body["vat_rate"], "IVA", high=30, whole=True)
    if "category" in body:
        doc["category"] = words(body["category"], 60, "Categoria")
    if "variant" in body:
        doc["variant"] = words(body["variant"], 60, "Variante")
    for key, label in (("min_stock", "Stock mínimo"), ("target_stock", "Stock ideal")):
        if key in body:
            doc[key] = number(body[key], label, high=1_000_000, digits=3)
    if "pack_size" in body:
        doc["pack_size"] = number(body["pack_size"], "Unidades por embalagem", low=0.001, high=100_000, digits=3)
    if "purchase_unit" in body:
        doc["purchase_unit"] = words(body["purchase_unit"], 20, "Unidade de compra")
    if "duration_min" in body:
        doc["duration_min"] = number(body["duration_min"], "Duração", high=100_000, whole=True)
    for key in ("track_lots", "discontinued"):
        if key in body:
            doc[key] = body[key] is True
    if "performer_id" in body:
        doc["performer_id"] = body["performer_id"] or None
        if doc["performer_id"] and not any(m["user_id"] == doc["performer_id"] for m in await tenant_members(p.tenant_id)):
            bad("Escolha uma pessoa da equipa.")
    links = {}
    for key, label in (("replacement_id", "Artigo substituto"), ("variant_of", "Artigo principal")):
        if key in body:
            doc[key] = body[key] or None
            if doc[key]:
                links[doc[key]] = label
    if "components" in body:
        out = []
        for row in rows(body["components"], 30, "Componentes"):
            qty = number(row.get("qty"), "Quantidade do componente", low=0.001, high=100_000, digits=3)
            if not row.get("product_id") or not qty:
                bad("Indique o artigo e a quantidade de cada componente.")
            out.append({"product_id": str(row["product_id"]), "qty": qty})
            links[out[-1]["product_id"]] = "Componente"
        if len({x["product_id"] for x in out}) != len(out):
            bad("Há componentes repetidos.")
        doc["components"] = out
    if own_id and own_id in links:
        bad(f"{links[own_id]}: escolha outro artigo.")
    if links:
        found = {r["id"]: r for r in await p.repo("products").find({"id": {"$in": list(links)}}, limit=50)}
        if set(links) - set(found):
            not_found("Produto")
        for part in doc.get("components") or []:
            row = found[part["product_id"]]
            if row.get("components") or row.get("type") == "service":
                bad("Um conjunto só pode ter artigos simples.")
    if "sources" in body:
        out = []
        for row in rows(body["sources"], 20, "Fornecedores"):
            if not row.get("supplier_id"):
                continue
            out.append({"supplier_id": str(row["supplier_id"]), "cost": number(row.get("cost"), "Custo", digits=4), "ref": words(row.get("ref"), 60, "Referência"),
                        "min_qty": number(row.get("min_qty"), "Quantidade mínima", high=1_000_000, digits=3),
                        "lead_days": number(row.get("lead_days"), "Prazo", high=365, whole=True)})
        ids = {x["supplier_id"] for x in out}
        if len(ids) != len(out):
            bad("Há fornecedores repetidos.")
        if len(await p.repo("suppliers").find({"id": {"$in": list(ids)}}, limit=50)) != len(ids):
            not_found("Fornecedor")
        doc["sources"] = out
        main = next((x for x in out if x["supplier_id"] == doc.get("supplier_id")), None)
        if main and main["cost"] is not None:
            doc["cost"] = main["cost"]
