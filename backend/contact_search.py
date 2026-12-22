"""Shared lookup semantics for the directory, global search and filtered exports."""
import re
import unicodedata

def fold(*parts) -> str:
    """Texto de pesquisa sem acentos nem maiúsculas."""
    text = " ".join(str(p) for p in parts if p)
    plain = "".join(c for c in unicodedata.normalize("NFD", text) if unicodedata.category(c) != "Mn")
    return plain.lower().strip()


def text_query(q: str) -> list[dict]:
    return [{"search": {"$regex": re.escape(token)}} for token in fold(q).split()[:8]]


_CONTACT_KINDS = {"customers", "suppliers"}
_SEPARATOR = r"[ \t().-]{0,4}"


def order_search_parts(raw):
    """Match the contact snapshot on records already within the order scope.

    Use the stored fields directly, so earlier records need no reindex.
    Keep the existing textual query as an alternative.
    """
    raw = (raw or "").strip()
    tokens = text_query(raw)
    if not tokens:
        return []
    if re.fullmatch(r"\+?[0-9(][0-9 \t().-]*", raw, flags=re.ASCII):
        digits = re.sub(r"[^0-9]", "", raw)
        if 6 <= len(digits) <= 15:
            return [{"$or": [{"$and": tokens},
                             {"customer_contact.phone": {"$regex": _SEPARATOR.join(digits)}}]}]
    if re.fullmatch(r"[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+", raw):
        return [{"$or": [{"$and": tokens},
                         {"customer_contact.email": {"$regex": "^" + re.escape(raw) + "$", "$options": "i"}}]}]
    return tokens


def catalog_query(kind, raw):
    raw = (raw or "").strip()
    tokens = text_query(raw)
    plain = {"$and": tokens} if tokens else {}
    if kind not in _CONTACT_KINDS:
        return plain

    nif = re.fullmatch(r"PT[ \t.-]*([0-9][0-9 \t.-]*)", raw, flags=re.IGNORECASE | re.ASCII)
    numeric = nif.group(1) if nif else raw
    if not re.fullmatch(r"\+?[0-9(][0-9 \t().-]*", numeric, flags=re.ASCII):
        return plain
    digits = re.sub(r"[^0-9]", "", numeric)
    if not 6 <= len(digits) <= 15:
        return plain
    pattern = _SEPARATOR.join(digits)
    exact_tax = {"tax_id": {"$regex": rf"^(?:[Pp][Tt]{_SEPARATOR})?{pattern}$"}}
    if nif:
        return exact_tax if len(digits) == 9 else plain
    return {"$or": [plain, {"phone": {"$regex": pattern}}, {"contacts.phone": {"$regex": pattern}}, exact_tax]}
