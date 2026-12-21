"""Normalização dos registos internos de tentativa sem resposta."""
import re

PREFIX = "Tentativa de contacto com o cliente · "
SUFFIX = " · Sem resposta"
CHANNELS = ("Telefone", "Email", "WhatsApp", "SMS", "Presencial", "Outro")
ATTEMPT_FILTER = "^" + re.escape(PREFIX) + "(?:" + "|".join(map(re.escape, CHANNELS)) + ")" + re.escape(SUFFIX) + r"(?=\r?\n|$)"


def attempt_channel(text: str) -> str | None:
    first_line = text.split("\n", 1)[0].removesuffix("\r")
    if not first_line.startswith(PREFIX) or not first_line.endswith(SUFFIX):
        return None
    value = first_line[len(PREFIX):-len(SUFFIX)]
    return value if value in CHANNELS else None
