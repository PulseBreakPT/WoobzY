"""Análise: comparar períodos e perguntar por palavras. Tudo com regras próprias, sem enviar dados para fora."""
import calendar
import re
import unicodedata
from datetime import date, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query

from authz import Principal, forbid, require
from commercial import net_cents
from core import valid_date
from fulfil import today
from inventory import SCALE
from operational import normalized
from planning import aging, change, cooling, plus
from policy import euro, line_amount, margin_pct, policy
from routes_orders import contact_name
from uow import stock_enabled

router = APIRouter(prefix="/api")


def local_day(p, stamp):
    try:
        return datetime.fromisoformat(stamp).astimezone(ZoneInfo(p.tenant.get("timezone", "Europe/Lisbon"))).date().isoformat()
    except ValueError:
        return stamp[:10]


# Comparar períodos -------------------------------------------------------------------------------
def spans(period, start, end, now):
    """(início, fim) do período e do anterior com a mesma duração. Um mês a meio compara-se com os mesmos dias do mês passado."""
    here = date.fromisoformat(now)
    if period in ("7", "30", "90"):
        first = plus(now, 1 - int(period))
        return (first, now), (plus(first, -int(period)), plus(first, -1))
    if period == "month":
        first, before = here.replace(day=1), (here.replace(day=1) - timedelta(days=1)).replace(day=1)
        last = min(here.day, calendar.monthrange(before.year, before.month)[1])
        return (first.isoformat(), now), (before.isoformat(), before.replace(day=last).isoformat())
    if period == "year":
        past = here.replace(year=here.year - 1, day=min(here.day, calendar.monthrange(here.year - 1, here.month)[1]))
        return (here.replace(month=1, day=1).isoformat(), now), (past.replace(month=1, day=1).isoformat(), past.isoformat())
    if not valid_date(start) or not valid_date(end) or start > end:
        raise HTTPException(422, "Indique o início e o fim do período.")
    size = (date.fromisoformat(end) - date.fromisoformat(start)).days + 1
    if size > 731:
        raise HTTPException(422, "Escolha um período até dois anos.")
    return (start, end), (plus(start, -size), plus(start, -1))


def measure(rows, vat):
    items = [{**i, "unit_price": float(line_amount(i)) / i["qty"] * (1 - float(o.get("discount_pct") or 0) / 100), "discount_pct": 0} for o in rows for i in o.get("items") or [] if not i.get("shipping") and i.get("qty")]
    done = [o for o in rows if o.get("delivered_at") and o.get("delivery_completed")]
    days = [max(0, (date.fromisoformat(o["delivered_at"][:10]) - date.fromisoformat(o["created_at"][:10])).days) for o in done]
    dated = [o for o in done if o.get("due_date")]
    sales = sum(net_cents(o) for o in rows)
    return {"orders": len(rows), "sales_cents": sales, "average_cents": round(sales / len(rows)) if rows else 0, "margin_pct": margin_pct(items, 0, vat),
            "days_to_finish": round(sum(days) / len(days), 1) if days else None, "on_time_pct": round(100 * sum(o["delivered_at"][:10] <= o["due_date"] for o in dated) / len(dated)) if dated else None,
            "customers": len({o["customer_id"] for o in rows if o.get("customer_id")})}


@router.get("/analysis/compare")
async def compare(period: Literal["7", "30", "90", "month", "year", "custom"] = "30", start: str = Query("", max_length=10), end: str = Query("", max_length=10),
                  p: Principal = Depends(require("dashboard:read"))):
    now = today(p)
    current, before = spans(period, start, end, now)
    rows = await p.repo("orders").find({"$and": [p.order_scope(), {"cancellation": {"$exists": False}, "created_at": {"$gte": plus(before[0], -1), "$lte": plus(current[1], 2)}}]}, limit=20000)
    dated = [(local_day(p, o["created_at"]), o) for o in rows]
    groups = [[o for d, o in dated if a <= d <= b] for a, b in (current, before)]
    vat = policy(p.tenant)["default_vat"]
    one, two = (measure(g, vat) for g in groups)
    if not p.can("catalog:write"):
        one["margin_pct"] = two["margin_pct"] = None
    names = {}
    for index, group in enumerate(groups):
        for order in group:
            for item in order.get("items") or []:
                if not item.get("shipping"):
                    row = names.setdefault(item.get("product_id") or item["name"], {"name": item["name"], "cents": [0, 0], "qty": [0, 0]})
                    row["cents"][index] += round(float(line_amount(item)) * (1 - float(order.get("discount_pct") or 0) / 100) * 100)
                    row["qty"][index] = round(row["qty"][index] + item["qty"], 3)
    size = (date.fromisoformat(current[1]) - date.fromisoformat(current[0])).days + 1
    step = max(1, -(-size // 14))
    series = []
    for offset in range(0, size, step):
        span = [(plus(a, offset), min(plus(a, offset + step - 1), b)) for a, b in (current, before)]
        series.append({"from": span[0][0], "to": span[0][1], "now_cents": sum(net_cents(o) for d, o in dated if span[0][0] <= d <= span[0][1]), "before_cents": sum(net_cents(o) for d, o in dated if span[1][0] <= d <= span[1][1])})
    return {"current": current, "before": before, "now": one, "then": two, "change": {k: change(one[k], two[k]) if one[k] is not None and two[k] is not None else None for k in one}, "series": series,
            "products": sorted(names.values(), key=lambda r: -abs(r["cents"][0] - r["cents"][1]))[:8]}


# Perguntar ao Cais -------------------------------------------------------------------------------
MONTHS = ("janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro")
EXAMPLES = ["Quem me deve dinheiro?", "Quanto vendi este mês?", "Que encomendas estão em atraso?", "Que artigos estão a acabar?", "Quais os produtos mais vendidos em 90 dias?", "Que clientes deixaram de comprar?",
            "Encomendas para amanhã", "Encomendas acima de 100 euros"]
STOP = set("a o as os um uma de do da dos das e em no na nos nas que quais qual quem quanto quantos quantas quanta me meu minha para por com foi foram esta este estes estas estao tenho ha mais lista mostra mostrar ver diz encomenda "
           "encomendas pedido pedidos cliente clientes vendi vendas venda faturei artigo artigos produto produtos stock hoje ontem amanha semana mes ano dias ultimos ultimas passado passada proximo proxima acima abaixo euros euro eur "
           "deve devem dinheiro pagar pago pagas pagos falta faltam aberto abertas aberta entregue entregues atraso atrasadas atrasada total comprou compraram quando ao aos dele dela so".split())


def readable(q):
    """Minúsculas e sem acentos, mas com os números como foram escritos."""
    plain = unicodedata.normalize("NFKD", q.replace("€", " euros ")).encode("ascii", "ignore").decode().lower()
    return " " + " ".join(re.sub(r"(?<!\d)[.,]|[.,](?!\d)|[^\w.,]", " ", plain).split()) + " "


def when_of(text, now):
    """(início, fim, nome) do tempo indicado na pergunta."""
    here = date.fromisoformat(now)
    monday = here - timedelta(days=here.weekday())
    first = here.replace(day=1)
    if match := re.search(r"(?:ultim[oa]s|em|nos|ha) (\d{1,3}) dias", text):
        return plus(now, 1 - int(match[1])), now, f"últimos {match[1]} dias"
    for key, start, end, name in (("depois de amanha", here + timedelta(2), here + timedelta(2), "depois de amanhã"), ("amanha", here + timedelta(1), here + timedelta(1), "amanhã"), ("ontem", here - timedelta(1), here - timedelta(1), "ontem"),
                                  ("semana passada", monday - timedelta(7), monday - timedelta(1), "semana passada"), ("proxima semana", monday + timedelta(7), monday + timedelta(13), "próxima semana"),
                                  ("mes passado", (first - timedelta(1)).replace(day=1), first - timedelta(1), "mês passado"), ("ano passado", date(here.year - 1, 1, 1), date(here.year - 1, 12, 31), "ano passado"),
                                  ("hoje", here, here, "hoje"), ("semana", monday, monday + timedelta(6), "esta semana"), ("este mes", first, here.replace(day=calendar.monthrange(here.year, here.month)[1]), "este mês"),
                                  ("este ano", date(here.year, 1, 1), date(here.year, 12, 31), "este ano")):
        if key in text:
            return start.isoformat(), end.isoformat(), name
    for index, month in enumerate(MONTHS, 1):
        if re.search(rf"\b{month}\b", text):
            named = re.search(rf"{month} (?:de )?(20\d\d)", text)
            year = int(named[1]) if named else here.year - (index > here.month)
            return date(year, index, 1).isoformat(), date(year, index, calendar.monthrange(year, index)[1]).isoformat(), f"{month.replace('marco', 'março')} de {year}"
    return None


def amount_of(text):
    match = re.search(r"(acima de|mais de|superior(?:es)? a|abaixo de|menos de|inferior(?:es)? a) (\d[\d. ]*(?:,\d{1,2})?) ?(?:euros?|eur|€)", text)
    if not match:
        return None
    return match[1].split()[0] in ("acima", "mais", "superior", "superiores"), round(float(match[2].replace(" ", "").replace(".", "").replace(",", ".")) * 100)


def named_in(text, rows):
    """O registo cujo nome aparece na pergunta: conta as palavras próprias do nome, não as comuns."""
    words = {w for w in re.findall(r"[a-z0-9]+", text) if w not in STOP and len(w) > 2 and not w.isdigit()}
    best, points = None, 0
    for row in rows:
        own = {w for w in re.findall(r"[a-z0-9]+", normalized(row["name"])) if len(w) > 2 and w not in STOP}
        hits = sum(len(w) for w in own if w in words or w.rstrip("s") in {x.rstrip("s") for x in words})
        if hits > points:
            best, points = row, hits
    return best if points >= 4 else None


@router.get("/ask")
async def ask(q: str = Query(min_length=2, max_length=200), p: Principal = Depends(require("order:read"))):
    text, now = readable(q), today(p)
    has = lambda *keys: any(k in text for k in keys)  # noqa: E731
    span, amount = when_of(text, now), amount_of(text)
    customers = await p.repo("customers").find({"archived": {"$ne": True}}, limit=5000) if p.can("catalog:read") else []
    products = await p.repo("products").find({}, limit=5000) if p.can("catalog:read") else []
    who = named_in(text, customers)
    what = None if who else named_in(text, products)
    orders = await p.repo("orders").find({"$and": [p.order_scope(), {"cancellation": {"$exists": False}}]}, sort=[("created_at", -1)], limit=10000)
    people, read = {c["id"]: c["name"] for c in customers}, []
    name = lambda o: people.get(o.get("customer_id")) or contact_name(o.get("customer_contact")) or "Sem cliente"  # noqa: E731
    fmt = lambda d: "/".join(reversed(d[:10].split("-"))) if d else "—"  # noqa: E731
    if who:
        read.append(who["name"])
        orders = [o for o in orders if o.get("customer_id") == who["id"]]
    if what:
        read.append(what["name"])
        orders = [o for o in orders if any(i.get("product_id") == what["id"] for i in o.get("items") or [])]

    def reply(answer, columns=(), rows=(), kind=""):
        rows = list(rows)
        return {"understood": True, "answer": answer, "read": [kind, *read] if kind else read, "columns": list(columns), "rows": rows[:50], "more": max(0, len(rows) - 50), "examples": EXAMPLES}

    if has("deve", "por receber", "divida", "por pagar", "vencid"):
        if not p.can("payment:manage"):
            forbid("Só quem gere pagamentos pode ver esta resposta.")
        terms = {c["id"]: c.get("payment_terms_days") for c in customers}
        groups = {}
        for order in orders:
            groups.setdefault(order.get("customer_id") or name(order), []).append(order)
        rows = [(name(g[0]), aging(g, terms.get(k), now), k) for k, g in groups.items()]
        rows = sorted(((n, a, k) for n, a, k in rows if a["outstanding_cents"]), key=lambda r: -r[1]["outstanding_cents"])
        total, late = sum(r[1]["outstanding_cents"] for r in rows), sum(r[1]["overdue_cents"] for r in rows)
        return reply(f"{len(rows)} {'cliente deve' if len(rows) == 1 else 'clientes devem'} {euro(total)}, dos quais {euro(late)} já venceram." if rows else "Ninguém deve nada.", ["Cliente", "Por receber", "Vencido", "Encomendas"],
                     [{"to": f"encomendas/{a['orders'][0]['id']}" if len(a["orders"]) == 1 else "contas", "cells": [n, euro(a["outstanding_cents"]), euro(a["overdue_cents"]), len(a["orders"])]} for n, a, k in rows], "Dívidas")
    if has("deixaram de comprar", "deixou de comprar", "parados", "a arrefecer", "sem comprar", "nao compram") and has("client"):
        groups = {}
        for order in orders:
            if order.get("customer_id") in people:
                groups.setdefault(order["customer_id"], []).append(order["created_at"])
        rows = sorted(((people[k], c) for k, g in groups.items() if (c := cooling(g, now))), key=lambda r: -r[1]["quiet_days"])
        return reply(f"{len(rows)} {'cliente parou' if len(rows) == 1 else 'clientes pararam'} de comprar ao ritmo habitual." if rows else "Todos os clientes habituais continuam a comprar.", ["Cliente", "Sem comprar há", "Costumava comprar a cada", "Última compra"],
                     [{"to": "posvenda/arrefecer", "cells": [n, f"{c['quiet_days']} dias", f"{c['rhythm_days']} dias", fmt(c["last_on"])]} for n, c in rows], "Clientes a arrefecer")
    if has("acabar", "rutura", "esgotad", "em falta", "stock", "repor"):
        if not p.can("catalog:read"):
            forbid()
        if not stock_enabled():
            return reply("O controlo de stock não está ligado nesta instalação.")
        from routes_planning import place_for, stock_picture
        from planning import runout
        place = place_for(p, "")
        picture = await stock_picture(p, place) if place else []
        if what:
            picture = [r for r in picture if r["product"]["id"] == what["id"]]
        rows = [(r, runout(max(0, r["available"]), r["use"], now)["days_left"]) for r in picture]
        if not what:
            rows = [(r, d) for r, d in rows if (d is not None and d <= 21) or (r["product"].get("min_stock") or 0) > r["available"] or (r["tracked"] and r["available"] <= 0)]
        rows.sort(key=lambda x: (9999 if x[1] is None else x[1], x[0]["available"]))
        answer = (f"{what['name']}: {rows[0][0]['available']:g} disponíveis" + (f", chega para {rows[0][1]} dias." if rows[0][1] is not None else ". Sem consumo recente.")) if what and rows else \
            f"{len(rows)} {'artigo precisa' if len(rows) == 1 else 'artigos precisam'} de atenção." if rows else "Nenhum artigo está a acabar."
        return reply(answer, ["Artigo", "Disponível", "A chegar", "Chega para"], [{"to": "reposicao", "cells": [r["product"]["name"], f"{r['available']:g}", f"{r['incoming']:g}", "—" if d is None else f"{d} dias"]} for r, d in rows], "Stock")
    if (has("mais vend", "vende mais", "vendem mais", "menos vend") or has("produto", "artigo")) and not what:
        start, end, label = span or (plus(now, -29), now, "últimos 30 dias")
        table = {}
        for order in orders:
            if start <= local_day(p, order["created_at"]) <= end:
                for item in order.get("items") or []:
                    if not item.get("shipping"):
                        row = table.setdefault(item.get("product_id") or item["name"], [item["name"], 0, 0])
                        row[1] += item["qty"] - (item.get("returned_qty") or 0)
                        row[2] += round(float(line_amount(item)) * 100)
        rows = sorted(table.values(), key=lambda r: r[1] if has("menos vend") else -r[2])[:20]
        read.append(label)
        return reply(f"{rows[0][0]} {'foi o menos vendido' if has('menos vend') else 'lidera'}, com {rows[0][1]:g} unidades e {euro(rows[0][2])}." if rows else f"Sem vendas: {label}.", ["Artigo", "Unidades", "Valor"],
                     [{"to": "produtos", "cells": [r[0], f"{r[1]:g}", euro(r[2])]} for r in rows], "Produtos vendidos")
    if has("melhor cliente", "melhores clientes", "maiores clientes", "top client", "compram mais", "comprou mais", "compra mais"):
        start, end, label = span or ("0000", "9999", "desde sempre")
        table = {}
        for order in orders:
            if start <= local_day(p, order["created_at"]) <= end:
                row = table.setdefault(order.get("customer_id") or name(order), [name(order), 0, 0])
                row[1] += 1
                row[2] += net_cents(order)
        rows = sorted(table.values(), key=lambda r: -r[2])[:20]
        read.append(label)
        return reply(f"{rows[0][0]} é quem compra mais: {euro(rows[0][2])}." if rows else f"Sem compras: {label}.", ["Cliente", "Encomendas", "Valor"], [{"to": "clientes", "cells": [r[0], r[1], euro(r[2])]} for r in rows], "Melhores clientes")
    if has("quanto vendi", "vendas", "faturei", "vendemos", "quanto fiz", "quanto comprou", "quanto gastou", "margem", "ticket"):
        start, end, label = span or (("0000", "9999", "desde sempre") if who or what else (now[:8] + "01", now, "este mês"))
        rows = [o for o in orders if start <= local_day(p, o["created_at"]) <= end]
        total = sum(net_cents(o) for o in rows)
        margin = margin_pct([i for o in rows for i in o.get("items") or [] if not i.get("shipping")], 0, policy(p.tenant)["default_vat"]) if has("margem") and p.can("catalog:write") else None
        read.append(label)
        return reply(f"{euro(total)} em {len(rows)} {'encomenda' if len(rows) == 1 else 'encomendas'}." + (f" Média de {euro(round(total / len(rows)))}." if rows else "") + (f" Margem de {margin:g}%.".replace(".", ",", 1) if margin is not None else ""),
                     ["Encomenda", "Cliente", "Criada", "Valor"], [{"to": "encomendas/" + o["id"], "cells": [o["number"], name(o), fmt(o["created_at"]), euro(net_cents(o))]} for o in rows], "Vendas")
    known = who or what or span or amount or has("encomenda", "pedido", "atras", "atraso", "bloquead", "sem prazo", "entrega", "levanta", "abert", "sem responsavel")
    if not known:
        return {"understood": False, "answer": "Ainda não sei responder a isso. Experimente uma destas perguntas.", "read": [], "columns": [], "rows": [], "more": 0, "examples": EXAMPLES}
    rows, closed_too = orders, bool(who or what) or has("entregues", "concluid", "fechad", "criad", "feitas", "todas")
    if has("atras") :
        rows, closed_too = [o for o in rows if o.get("due_date") and o["due_date"] < now and not o.get("delivery_completed")], False
        read.append("em atraso")
    if has("bloquead"):
        rows = [o for o in rows if o.get("blocked")]
        read.append("bloqueadas")
    if has("sem prazo"):
        rows = [o for o in rows if not o.get("due_date")]
        read.append("sem prazo")
    if has("sem responsavel"):
        rows = [o for o in rows if not o.get("assignee_id")]
        read.append("sem responsável")
    if has("para entregar", "entregas", "ao domicilio"):
        rows = [o for o in rows if o.get("delivery_required")]
        read.append("com entrega")
    if has("levanta"):
        rows = [o for o in rows if o.get("delivery_required") is False]
        read.append("para levantar")
    if has("abert"):
        closed_too = False
        read.append("em aberto")
    if span:
        made = has("criad", "feitas", "fiz", "comprou", "compraram", "entrou", "entraram") or (span[1] < now and not has("prazo"))
        rows = [o for o in rows if span[0] <= (local_day(p, o["created_at"]) if made else o.get("due_date") or "") <= span[1]]
        closed_too = closed_too or made
        read.append(("criadas " if made else "prazo ") + span[2])
    if amount:
        rows = [o for o in rows if (net_cents(o) > amount[1]) == amount[0] and net_cents(o) != amount[1]]
        read.append(("acima de " if amount[0] else "abaixo de ") + euro(amount[1]))
    rows = [o for o in rows if closed_too or not o.get("is_closed")]
    if not closed_too:
        rows.sort(key=lambda o: o.get("due_date") or "9999")
    statuses = {s["id"]: s["name"] for s in p.tenant["statuses"]}
    return reply(f"{len(rows)} {'encomenda' if len(rows) == 1 else 'encomendas'}, {euro(sum(net_cents(o) for o in rows))} no total." if rows else "Nenhuma encomenda corresponde.", ["Encomenda", "Cliente", "Estado", "Prazo", "Valor"],
                 [{"to": "encomendas/" + o["id"], "cells": [o["number"], name(o), statuses.get(o["status_id"], ""), fmt(o.get("due_date")), euro(net_cents(o))]} for o in rows], "Encomendas")
