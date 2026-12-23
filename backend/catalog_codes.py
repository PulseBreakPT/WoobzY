import hashlib

from fastapi import HTTPException
from stdnum import ean


def validate_ean13(value: str, context: str = "") -> str:
    code = value.strip()
    if code and (len(code) != 13 or not code.isascii() or not code.isdigit() or not ean.is_valid(code)):
        raise HTTPException(422, f"{context}EAN13 inválido. Confirme os 13 algarismos, incluindo o dígito de controlo.")
    return code


def internal_ean(seed: str) -> str:
    """Código próprio da loja, na gama 29 reservada a uso interno. O mesmo registo recebe sempre o mesmo código."""
    digits = "29" + str(int(hashlib.sha256(seed.encode()).hexdigest(), 16) % 10**10).zfill(10)
    return digits + ean.calc_check_digit(digits)


async def assign_ean(p, doc: dict) -> None:
    """Todos os produtos e serviços têm EAN: sem código do fabricante, recebem um interno."""
    if doc.get("ean13"):
        return
    code, turn = internal_ean(doc["id"]), 0
    while await p.repo("products").find_one({"ean13": code, "id": {"$ne": doc["id"]}}, projection={"id": 1}):
        turn += 1
        code = internal_ean(f"{doc['id']}:{turn}")
    doc["ean13"] = code
    doc["search"] = f"{doc.get('search') or ''} {code}".strip()


async def ensure_eans(p) -> None:
    """Completa os registos criados antes de o EAN ser obrigatório."""
    rows = await p.repo("products").find({"$or": [{"ean13": {"$exists": False}}, {"ean13": None}, {"ean13": ""}]}, limit=2000)
    for row in rows:
        await assign_ean(p, row)
        await p.repo("products").update_one({"id": row["id"], "ean13": {"$in": [None, ""]}}, {"$set": {"ean13": row["ean13"], "search": row["search"]}})


MAX_CODES = 20


def clean_codes(value, main: str = "") -> list[str]:
    """Outros EAN do mesmo artigo: embalagem antiga, outra cor da caixa, outro fornecedor. O principal fica de fora."""
    if not isinstance(value, list) or not all(isinstance(code, str) for code in value):
        raise HTTPException(422, "Os outros EAN deste artigo não são válidos.")
    codes = [code for code in dict.fromkeys(validate_ean13(code) for code in value) if code and code != main]
    if len(codes) > MAX_CODES:
        raise HTTPException(422, f"Um artigo pode ter até {MAX_CODES} EAN adicionais.")
    return codes


def codes_of(product: dict) -> list[str]:
    return [code for code in (product.get("ean13"), *(product.get("codes") or [])) if code]


def code_query(code: str) -> dict:
    return {"$or": [{"ean13": code}, {"codes": code}]}
