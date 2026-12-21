from fastapi import HTTPException
from stdnum import ean


def validate_ean13(value: str, context: str = "") -> str:
    code = value.strip()
    if code and (len(code) != 13 or not code.isascii() or not code.isdigit() or not ean.is_valid(code)):
        raise HTTPException(422, f"{context}EAN13 inválido. Confirme os 13 algarismos, incluindo o dígito de controlo.")
    return code