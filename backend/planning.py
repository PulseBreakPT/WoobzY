"""Contas de planeamento, sem base de dados: consumo, reposição, ritmo dos clientes, dívida e percurso."""
import math
import re
from datetime import date, timedelta
from statistics import median

from commercial import payment_summary
from operational import normalized


def plus(day, days) -> str:
    return (date.fromisoformat(day) + timedelta(days=days)).isoformat()


def between(start, end) -> int:
    return (date.fromisoformat(end[:10]) - date.fromisoformat(start[:10])).days


def month_add(day, months) -> str:
    value = date.fromisoformat(day[:10])
    index = value.month - 1 + months
    year, month = value.year + index // 12, index % 12 + 1
    last = (date(year + month // 12, month % 12 + 1, 1) - timedelta(days=1)).day
    return date(year, month, min(value.day, last)).isoformat()


# Stock -------------------------------------------------------------------------------------------
def daily_use(sales, today, window=60) -> dict:
    """Consumo médio por dia. `sales` é [(produto, quantidade, dia)]; só conta desde a primeira venda dentro da janela."""
    since, first, total = plus(today, -window), {}, {}
    for product_id, qty, when in sales:
        if when[:10] < since or when[:10] > today:
            continue
        total[product_id] = total.get(product_id, 0) + qty
        first[product_id] = min(first.get(product_id, today), when[:10])
    # Menos de duas semanas de história não chega para inventar um ritmo maior.
    return {key: max(0, value) / max(14, between(first[key], today) + 1) for key, value in total.items()}


def runout(available, use, today) -> dict:
    if use <= 0:
        return {"days_left": None, "runs_out_on": None}
    days = max(0, math.floor(available / use + 1e-9))
    return {"days_left": days, "runs_out_on": plus(today, min(days, 3650))}


# Clientes ----------------------------------------------------------------------------------------
def cooling(dates, today):
    """Três ou mais dias de compra e um silêncio acima do ritmo do próprio cliente."""
    days = sorted({date.fromisoformat(d[:10]) for d in dates if d})
    if len(days) < 3:
        return None
    rhythm = max(3, round(median((b - a).days for a, b in zip(days, days[1:]))))
    quiet = (date.fromisoformat(today) - days[-1]).days
    if quiet <= 1.5 * rhythm:
        return None
    return {"rhythm_days": rhythm, "quiet_days": quiet, "last_on": days[-1].isoformat(), "level": "cold" if quiet > 3 * rhythm else "cooling"}


def points_earned(order, per_euro) -> int:
    """Só pontua o que foi entregue, está fechado e foi mesmo pago."""
    if not order.get("is_closed") or order.get("cancellation") or not order.get("delivery_completed"):
        return 0
    credit = sum(m["amount_cents"] * (1 if m["kind"] == "payment" else -1) for m in order.get("payment_movements") or [] if m.get("method") in ("credit", "voucher"))
    return max(0, int((order.get("paid_cents", 0) - credit) * per_euro // 100))


BUCKETS = (("current", "Por vencer"), ("d30", "1 a 30 dias"), ("d60", "31 a 60 dias"), ("d90", "61 a 90 dias"), ("older", "Mais de 90 dias"))


def due_day(order, terms):
    delivered = str(order.get("delivered_at") or "")[:10]
    return plus(delivered, terms or 0) if delivered else None


def plan_parts(order) -> list:
    """Cada prestação com o que ainda falta. O que se paga abate primeiro a mais antiga."""
    plan = order.get("plan") or {}
    paid = max(0, order.get("paid_cents", 0) - plan.get("base_cents", 0))
    out = []
    for part in plan.get("parts") or []:
        used = min(paid, part["amount_cents"])
        paid -= used
        out.append({**part, "left_cents": part["amount_cents"] - used})
    owed = payment_summary(order)["outstanding_cents"]
    for part in reversed(out):  # uma devolução baixa a última prestação, não a próxima
        over = max(0, sum(x["left_cents"] for x in out) - max(0, owed))
        part["left_cents"] -= min(over, part["left_cents"])
    return out


def aging(orders, terms, today) -> dict:
    out, rows = {key: 0 for key, _ in BUCKETS}, []
    for order in orders:
        owed = payment_summary(order)["outstanding_cents"]
        if owed <= 0:
            continue
        parts = [x for x in plan_parts(order) if x["left_cents"]]
        if parts:
            for part in parts:
                late = between(part["due"], today)
                out["current" if late <= 0 else "d30" if late <= 30 else "d60" if late <= 60 else "d90" if late <= 90 else "older"] += part["left_cents"]
            out["current"] += owed - sum(x["left_cents"] for x in parts)
            rows.append({"id": order["id"], "number": order["number"], "outstanding_cents": owed, "due_on": parts[0]["due"], "days_late": max(0, between(parts[0]["due"], today)), "parts": len(parts)})
            continue
        due = due_day(order, terms)
        late = between(due, today) if due else 0
        key = "current" if late <= 0 else "d30" if late <= 30 else "d60" if late <= 60 else "d90" if late <= 90 else "older"
        out[key] += owed
        rows.append({"id": order["id"], "number": order["number"], "outstanding_cents": owed, "due_on": due, "days_late": max(0, late)})
    rows.sort(key=lambda r: (-r["days_late"], r["due_on"] or "9999", r["number"]))
    return {"buckets": out, "orders": rows, "outstanding_cents": sum(out.values()), "overdue_cents": sum(v for k, v in out.items() if k != "current"),
            "days_late": max((r["days_late"] for r in rows), default=0)}


STAGES = ((1, "Lembrete"), (15, "Segundo aviso"), (30, "Último aviso"))


def dunning_stage(days_late) -> int:
    return sum(days_late >= start for start, _ in STAGES)


# Percurso ----------------------------------------------------------------------------------------
# Centro aproximado das localidades e dos códigos postais. Serve para ordenar paragens, não para medir quilómetros.
PLACES = {"lisboa": (38.72, -9.14), "amadora": (38.76, -9.23), "sintra": (38.80, -9.38), "cascais": (38.70, -9.42), "oeiras": (38.69, -9.31),
          "loures": (38.83, -9.17), "odivelas": (38.79, -9.18), "vila franca de xira": (38.96, -8.99), "torres vedras": (39.09, -9.26), "mafra": (38.94, -9.33),
          "almada": (38.68, -9.16), "seixal": (38.64, -9.10), "barreiro": (38.66, -9.07), "montijo": (38.71, -8.97), "setubal": (38.52, -8.89), "palmela": (38.57, -8.90),
          "sines": (37.96, -8.87), "santarem": (39.24, -8.69), "tomar": (39.60, -8.41), "abrantes": (39.46, -8.20), "leiria": (39.74, -8.81), "caldas da rainha": (39.40, -9.14),
          "marinha grande": (39.75, -8.93), "pombal": (39.92, -8.63), "coimbra": (40.21, -8.43), "figueira da foz": (40.15, -8.86), "aveiro": (40.64, -8.65), "agueda": (40.57, -8.45),
          "ovar": (40.86, -8.63), "viseu": (40.66, -7.91), "guarda": (40.54, -7.27), "covilha": (40.28, -7.50), "castelo branco": (39.82, -7.49), "portalegre": (39.29, -7.43),
          "elvas": (38.88, -7.16), "evora": (38.57, -7.91), "estremoz": (38.84, -7.59), "beja": (38.02, -7.86), "faro": (37.02, -7.93), "loule": (37.14, -8.02), "olhao": (37.03, -7.84),
          "tavira": (37.13, -7.65), "albufeira": (37.09, -8.25), "portimao": (37.14, -8.54), "lagos": (37.10, -8.67), "porto": (41.15, -8.61), "vila nova de gaia": (41.13, -8.61),
          "matosinhos": (41.18, -8.69), "maia": (41.23, -8.62), "gondomar": (41.15, -8.53), "valongo": (41.19, -8.50), "penafiel": (41.21, -8.28), "braga": (41.55, -8.42),
          "guimaraes": (41.44, -8.30), "barcelos": (41.53, -8.62), "famalicao": (41.41, -8.52), "viana do castelo": (41.69, -8.83), "vila real": (41.30, -7.74), "chaves": (41.74, -7.47),
          "braganca": (41.81, -6.76), "mirandela": (41.49, -7.18), "funchal": (32.65, -16.91), "ponta delgada": (37.74, -25.67)}
CODES = {"1": "lisboa", "25": "torres vedras", "26": "loures", "27": "sintra", "28": "almada", "29": "setubal", "20": "santarem", "21": "santarem", "22": "abrantes", "23": "tomar",
         "24": "leiria", "30": "coimbra", "31": "pombal", "32": "coimbra", "33": "coimbra", "34": "viseu", "35": "viseu", "36": "viseu", "37": "aveiro", "38": "aveiro", "4": "porto",
         "43": "porto", "44": "vila nova de gaia", "45": "ovar", "46": "penafiel", "47": "braga", "48": "guimaraes", "49": "viana do castelo", "50": "vila real", "51": "vila real",
         "52": "braganca", "53": "braganca", "54": "chaves", "60": "castelo branco", "61": "castelo branco", "62": "covilha", "63": "guarda", "64": "guarda", "70": "evora", "71": "estremoz",
         "72": "evora", "73": "portalegre", "74": "portalegre", "75": "sines", "76": "beja", "77": "beja", "78": "beja", "80": "faro", "81": "loule", "82": "albufeira", "83": "albufeira",
         "84": "albufeira", "85": "portimao", "86": "lagos", "87": "olhao", "88": "tavira", "89": "tavira", "90": "funchal", "95": "ponta delgada"}


def locate(address):
    """(posição, código postal) de uma morada. A localidade no fim da morada vale mais do que uma rua com o mesmo nome."""
    codes = re.findall(r"\b(\d{4})-(\d{3})\b", address or "")
    code = int("".join(codes[-1])) if codes else None
    text = " " + re.sub(r"[^a-z0-9]+", " ", normalized(address)) + " "
    found = [(text.rfind(f" {name} "), len(name), name) for name in PLACES if f" {name} " in text]
    if code:
        digits = f"{code:07d}"
        name = next((CODES[digits[:n]] for n in (2, 1) if digits[:n] in CODES), None)
        named = max(found)[2] if found else None
        return PLACES.get(named or name), code
    return (PLACES[max(found)[2]] if found else None), None


def distance(a, b) -> float:
    if not a["at"] or not b["at"]:
        return 40.0  # sem posição: nem perto nem longe
    (la, lo), (lb, lp) = a["at"], b["at"]
    km = 111 * math.hypot(la - lb, (lo - lp) * math.cos(math.radians((la + lb) / 2)))
    if a["code"] and b["code"]:
        km += min(8, abs(a["code"] - b["code"]) / 1000)
    return km


def best_route(stops, origin="") -> list:
    """Ordena as paragens: respeita as horas marcadas e, dentro disso, encurta o caminho. Devolve os ids."""
    points = [{"id": s["id"], "from": s.get("from") or "", "to": s.get("to") or "", **dict(zip(("at", "code"), locate(s.get("address"))))} for s in stops]
    start = {**dict(zip(("at", "code"), locate(origin))), "from": "", "to": ""}

    def clock(value, default):
        return int(value[:2]) * 60 + int(value[3:]) if value else default

    def cost(order):
        total, now, here = 0.0, None, start
        for point in order:
            km = distance(here, point) if here["at"] else 0
            total += km
            now = clock(point["from"], 540) if now is None else max(now + 10 + km * 1.2, clock(point["from"], 0))
            total += 20 * max(0, now - clock(point["to"], 1440))  # chegar depois da hora custa mais do que andar mais
            here = point
        return total
    route = []
    for point in sorted(points, key=lambda x: (x["to"] or "99", x["from"] or "99")):  # inserção no melhor sítio
        route = min((route[:i] + [point] + route[i:] for i in range(len(route) + 1)), key=cost)
    for _ in range(4):
        best = min((route[:i] + route[i:j][::-1] + route[j:] for i in range(len(route)) for j in range(i + 2, len(route) + 1)), key=cost, default=route)
        if cost(best) + 1e-6 >= cost(route):
            break
        route = best
    return [point["id"] for point in route]


# Períodos ----------------------------------------------------------------------------------------
def change(now, before):
    return None if not before else round((now - before) / abs(before) * 100, 1)
