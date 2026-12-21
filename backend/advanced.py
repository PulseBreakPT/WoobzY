"""Pure rules for operational intelligence and secure order sharing."""
from datetime import date, timedelta
from statistics import median
import csv
import hashlib
import io
import secrets

def date_age(value, today):
    try:
        return max(0, (date.fromisoformat(today) - date.fromisoformat(str(value)[:10])).days)
    except (ValueError, TypeError):
        return None

def attention(order, today, settings):
    if order.get("is_closed"):
        return []
    flags = []
    stale = date_age(order.get("updated_at"), today)
    age = date_age(order.get("stage_entered_at"), today)
    if stale is not None and stale >= settings.get("stale_days", 3):
        flags.append({"kind":"stale","reason":f"Sem atividade há {stale} dias","action":"Contactar o responsável e registar o seguimento."})
    limit = settings.get("stage_sla", {}).get(order.get("status_id"), settings.get("sla_days", 7))
    if age is not None and age >= limit:
        flags.append({"kind":"sla","reason":f"Etapa atual há {age} dias (limite: {limit})","action":"Rever o impedimento e acordar a próxima etapa."})
    missing = [{"name": i.get("name") or "Artigo", "missing": round(max(0, i["qty"]-i.get("received_qty", 0)), 6), "supplier_id": i.get("supplier_id")}
               for i in order.get("items", []) if i.get("received_qty", 0) < i["qty"] and not order.get("delivery_completed")]
    if missing:
        flags.append({"kind":"dependency","reason":f"{len(missing)} artigo(s) por receber","action":"Confirmar disponibilidade dos artigos pendentes.","items":missing})
    return flags

def estimate(order, history, today):
    durations = []
    for row in history:
        if not row.get("delivered_at") or not row.get("created_at"):
            continue
        days = date_age(row["created_at"], str(row["delivered_at"])[:10])
        if days is not None and str(row["delivered_at"])[:10] >= str(row["created_at"])[:10]:
            durations.append(days)
    if len(durations) < 5 or order.get("delivery_completed") or order.get("is_closed"):
        return None
    created = date.fromisoformat(order["created_at"][:10])
    value = created + timedelta(days=round(median(durations)))
    return {"date":value.isoformat(),"sample":len(durations),"behind":value<date.fromisoformat(today),"method":"Mediana histórica desde criação até entrega"}

def anomaly(item, product, history=()):
    flags=[]
    if product and product.get("price") and abs(item.get("unit_price", 0)-product["price"])/product["price"] > .25:
        flags.append("Preço difere mais de 25% do catálogo")
    identifier=item.get("product_id")
    quantities=[i["qty"] for row in history for i in row.get("items",[]) if identifier and i.get("product_id")==identifier and i.get("qty",0)>0]
    if len(quantities)>=5 and item["qty"]>=3*median(quantities):
        flags.append(f"Quantidade pelo menos 3 vezes superior à mediana de {len(quantities)} linhas históricas")
    return " · ".join(flags) or None

def make_token():
    raw = secrets.token_urlsafe(32)
    return raw, token_hash(raw)

def token_hash(raw):
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()

def line_reservation(qty, received, delivered, requested):
    if not 0 <= requested <= received-delivered <= qty:
        raise ValueError("A reserva não pode ultrapassar a quantidade recebida ainda por entregar.")
    return requested

def returned_quantity(delivered, returned, requested):
    if not 0 < requested <= delivered-returned:
        raise ValueError("A devolução não pode ultrapassar a quantidade entregue ainda não devolvida.")
    return round(returned+requested, 6)

def read_csv(data):
    text = data.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text), delimiter=";" if ";" in text.splitlines()[0] else ",")
    if not reader.fieldnames or "titulo" not in reader.fieldnames:
        raise ValueError("O ficheiro precisa da coluna titulo.")
    rows = []
    for row in reader:
        if len(rows) >= 100:
            raise ValueError("Importe até 100 encomendas de cada vez.")
        rows.append(row)
    if not rows:
        raise ValueError("Não existem linhas para importar.")
    return rows
