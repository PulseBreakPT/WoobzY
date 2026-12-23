"""Lê uma mensagem do cliente e propõe artigos, quantidades e prazo. Só sugere: quem confirma é sempre a pessoa."""
import re
import unicodedata
from datetime import date, timedelta

NUMBERS = {"um": 1, "uma": 1, "dois": 2, "duas": 2, "tres": 3, "quatro": 4, "cinco": 5, "seis": 6, "sete": 7, "oito": 8, "nove": 9, "dez": 10,
           "onze": 11, "doze": 12, "quinze": 15, "vinte": 20, "trinta": 30, "quarenta": 40, "cinquenta": 50, "cem": 100, "duzias": 12, "duzia": 12}
WEEK = {"segunda": 0, "terca": 1, "quarta": 2, "quinta": 3, "sexta": 4, "sabado": 5, "domingo": 6}
UNITS = {"un", "uns", "unid", "unidade", "unidades", "cx", "caixas", "x", "pcs", "peca", "pecas", "rolo", "rolos", "pacote", "pacotes", "kg", "saco", "sacos", "embalagem", "embalagens"}
STOP = {"de", "da", "do", "das", "dos", "a", "o", "as", "os", "e", "para", "por", "com", "em", "no", "na", "que", "mais", "favor", "preciso", "precisava", "precisamos",
        "queria", "queriamos", "quero", "pode", "podem", "enviar", "mandar", "obrigado", "obrigada", "bom", "boa", "dia", "tarde", "noite", "ola", "encomendar", "pedido",
        "encomenda", "cumprimentos", "tambem", "ate", "ao", "aos", "meu", "minha", "se", "faz", "fazem", "amanha", "hoje", "proxima", "proximo", "feira"} | set(WEEK)
MONEY_OR_PHONE = re.compile(r"(?:\+351\s*)?\b9\d{2}\s?\d{3}\s?\d{3}\b|\b\d+(?:[.,]\d+)?\s*€")


def normalized(text):
    """Minúsculas e sem acentos, com a pontuação intacta: as datas e as medidas precisam dela."""
    return "".join(c for c in unicodedata.normalize("NFD", str(text or "").casefold()) if not unicodedata.combining(c))


def stem(word):
    """Singular e plural contam como a mesma palavra."""
    for end, new in (("oes", "ao"), ("aes", "ao"), ("ais", "al"), ("eis", "el"), ("ois", "ol"), ("ns", "m"), ("res", "r"), ("zes", "z")):
        if word.endswith(end) and len(word) > len(end) + 1:
            return word[:-len(end)] + new
    return word[:-1] if word.endswith("s") and len(word) > 3 else word


def tokens(text):
    return [stem(w) for w in re.findall(r"[a-z0-9]+(?:[.,x][0-9]+)*", normalized(text)) if w not in STOP]


def wanted_day(text, today):
    """O prazo pedido, quando é dito sem ambiguidade."""
    plain, now = normalized(text), date.fromisoformat(today)
    if re.search(r"\bdepois de amanha\b", plain):
        return (now + timedelta(days=2)).isoformat()
    if re.search(r"\bamanha\b", plain):
        return (now + timedelta(days=1)).isoformat()
    found = re.search(r"\b(?:dia |ate |para )?(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?\b", plain)
    if found:
        try:
            value = date(int(found[3] or now.year), int(found[2]), int(found[1]))
            return (value if found[3] or value >= now else value.replace(year=now.year + 1)).isoformat()
        except ValueError:
            return None
    found = re.search(r"\b(?:para|ate|na|a)\s+(?:a\s+)?(?:proxima\s+)?(" + "|".join(WEEK) + r")\b", plain)
    if found:
        return (now + timedelta(days=(WEEK[found[1]] - now.weekday()) % 7 or 7)).isoformat()
    return now.isoformat() if re.search(r"\b(?:para|ainda) hoje\b", plain) else None


def pieces(text):
    """Cada artigo costuma vir na sua linha; numa frase, separa-se nas vírgulas e antes de cada quantidade."""
    out = []
    word = "|".join(NUMBERS)
    for line in re.split(r"[\r\n;•]+", text):
        for part in re.split(r",(?!\d)|\s+e\s+(?=(?:\d+|" + word + r"|mais)\b)|[.!?]\s+", line, flags=re.I):
            part = part.strip(" \t-*·")
            if part:
                out.append(part)
    return out[:60]


def quantity_in(text, spare=()):
    """A quantidade e o resto do texto. As medidas que fazem parte do nome do artigo não são quantidades."""
    rest = normalized(text).strip(" .,:!-*")
    while (word := re.match(r"[a-z]+\b[\s,:]*", rest)) and word[0].strip(" ,:") in STOP:  # «queria 12 fitas»
        rest = rest[word.end():]
    rules = (r"^(\d+(?:[.,]\d{1,3})?)\s*(?:x|un\w*|cx|rolos?|sacos?|pacotes?|caixas?|pecas?)?\b(?!\s*(?:cm|mm|ml|x\s*\d))", r"\b(?:x|qtd|quantidade)[\s:.]*(\d+(?:[.,]\d{1,3})?)\b",
             r"[\s\-:(](\d+(?:[.,]\d{1,3})?)\s*(?:x|un\w*|cx|rolos?|sacos?|pacotes?|caixas?|pecas?)\)?$", r"\b(\d+(?:[.,]\d{1,3})?)\s*(?:un\w*|cx|rolos?|sacos?|pacotes?|caixas?|pecas?)\b")
    for rule in rules:
        found = re.search(rule, rest)
        if found and float(found[1].replace(",", ".")) > 0:
            return float(found[1].replace(",", ".")), (rest[:found.start(1)] + " " + rest[found.end(1):]).strip()
    for found in re.finditer(r"\b[a-z]+\b", rest):
        if found[0] in NUMBERS:
            after = rest[found.end():].strip()
            times = 12 if found[0] not in ("duzia", "duzias") and re.match(r"duzias?\b", after) else 1
            return float(NUMBERS[found[0]] * times), (rest[:found.start()] + " " + re.sub(r"^duzias?\b", "", after)).strip()
    found = re.search(r"\s(\d{1,5})$", rest)
    if found and found[1] not in spare:
        return float(found[1]), rest[:found.start()].strip()
    return None, rest


def index_products(products):
    rows, seen = [], {}
    for product in products:
        words = set(tokens(product.get("name") or ""))
        rows.append((product, words, normalized(product.get("sku") or "")))
        for word in words:
            seen[word] = seen.get(word, 0) + 1
    return rows, seen


def matches(rest, rows, seen, habits=()):
    """Até quatro artigos, do mais ao menos provável. Uma palavra rara vale mais; o que o cliente já compra desempata."""
    asked = set(tokens(rest)) - {stem(u) for u in UNITS}
    if not asked:
        return []
    out = []
    for product, words, sku in rows:
        if sku and re.search(r"(?<![a-z0-9])" + re.escape(sku) + r"(?![a-z0-9])", rest):
            out.append((2.0, product))
            continue
        common = {a for a in asked if any(a == w or len(a) > 3 and len(w) > 3 and (w.startswith(a) or a.startswith(w)) for w in words)}
        if not common:
            continue
        weight = lambda w: 1 / seen.get(w, 1) ** .5  # noqa: E731
        known = sum(weight(w) for w in common)
        score = known / (known + sum(weight(w) for w in asked - common)) * .65 + len(common) / max(1, len(words)) * .35
        out.append((score + (.08 if product["id"] in habits else 0), product))
    out.sort(key=lambda x: (-x[0], x[1].get("name") or ""))
    return [(round(s, 3), p) for s, p in out[:4] if s >= .3]


def read_text(text, products, today, habits=()):
    rows, seen = index_products(products)
    codes, lines, left = {}, [], []
    for product in products:
        for value in (product.get("ean13"), *(product.get("codes") or [])):
            if value and product not in codes.setdefault(value, []):
                codes[value].append(product)
    clean = MONEY_OR_PHONE.sub(" ", text)
    for piece in pieces(clean):
        code = next((c for c in re.findall(r"\b\d{13}\b", piece) if c in codes), None)
        qty, rest = quantity_in(re.sub(r"\b\d{13}\b", " ", piece) if code else piece)
        found = [(2.0, product) for product in codes[code][:4]] if code else matches(rest, rows, seen, habits)
        if not found:
            # «caixas de cartão, 15 unidades»: a quantidade veio à parte.
            if qty and lines and lines[-1]["guessed_qty"] and not set(tokens(rest)) - {stem(u) for u in UNITS}:
                lines[-1].update(qty=qty, guessed_qty=False, sure=lines[-1]["clear"])
            elif qty and len(tokens(rest)) and not wanted_day(piece, today):
                left.append(piece[:160])
            continue
        if qty is None and found[0][0] < .6:
            continue
        sure = found[0][0] >= .6 and (len(found) == 1 or found[0][0] - found[1][0] >= .12)
        lines.append({"text": piece[:160], "qty": qty or 1, "guessed_qty": qty is None, "clear": sure, "sure": sure and qty is not None,
                      "options": [{k: p.get(k) for k in ("id", "name", "sku", "ean13", "price")} for _, p in found]})
    for line in lines:
        del line["clear"]
    return {"lines": lines[:50], "unread": left[:20], "due_date": wanted_day(text, today)}
