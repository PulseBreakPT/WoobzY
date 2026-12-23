"""Data que se pode prometer: chegada dos artigos, tempo de execução e dias em que a equipa ainda tem lugar."""
from datetime import date, timedelta
from statistics import median

from policy import supplier_eta


def real_leads(orders, today):
    """Dias que cada fornecedor demorou nas últimas receções completas. Com menos de três, não se tira conclusão."""
    samples = {}
    for order in orders:
        for item in order.get("items") or []:
            start, end = str(order.get("created_at") or "")[:10], str(item.get("received_on") or item.get("received_at") or "")[:10]
            if item.get("supplier_id") and len(start) == len(end) == 10 and start <= end <= today and not item.get("from_stock_qty"):
                samples.setdefault(item["supplier_id"], []).append((date.fromisoformat(end) - date.fromisoformat(start)).days)
    return {sid: round(median(rows[:20])) for sid, rows in samples.items() if len(rows) >= 3}


def show(day):
    return "/".join(reversed(day.split("-")))


def promise(rows, today, *, leads=None, make_days=0, booked=None, capacity=None):
    """rows: linhas do plano, com chegada prevista. Devolve a data e os motivos, ou nenhuma data quando falta um prazo."""
    if not rows:
        return {"date": None, "reasons": []}
    ready, reasons = today, []
    missing = [r for r in rows if r["to_buy"] and not r["eta"]]
    if missing:
        return {"date": None, "reasons": [f"Falta o prazo do fornecedor de «{missing[0]['name']}»."]}
    for row in rows:
        if not row["to_buy"]:
            continue
        eta, real = row["eta"], (leads or {}).get(row.get("supplier_id"))
        observed = (date.fromisoformat(today) + timedelta(days=real)).isoformat() if real is not None else None
        slow = bool(observed and observed > eta)
        arrival = observed if slow else eta
        if arrival > ready:
            ready = arrival
            reasons = [f"«{row['name']}» chega a {show(arrival)}." + (f" {row['supplier']} tem demorado {real} dias, mais do que o combinado." if slow else "")]
    if not reasons:
        reasons.append("Está tudo em stock.")
    if make_days:
        ready = supplier_eta(None, ready, make_days)
        reasons.append(f"Mais {make_days} {'dia útil' if make_days == 1 else 'dias úteis'} para fazer.")
    value, full = date.fromisoformat(ready), 0
    for _ in range(120):
        weekend = value.weekday() > 4
        if not weekend and (not capacity or (booked or {}).get(value.isoformat(), 0) < capacity):
            break
        full += not weekend
        value += timedelta(days=1)
    if full:
        reasons.append(f"{full} {'dia já está cheio' if full == 1 else 'dias já estão cheios'}: a equipa trata até {capacity} encomendas por dia.")
    return {"date": value.isoformat(), "reasons": reasons}
