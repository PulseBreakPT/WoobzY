"""Normalização de contactos internos, mantendo compatibilidade com notas antigas."""
import re

PREFIX = "Tentativa de contacto com o cliente · "
CHANNELS = ("Telefone", "Email", "WhatsApp", "SMS", "Presencial", "Outro")
RESULTS = ("Sem resposta", "Contacto efetuado", "A aguardar resposta")
SEPARATOR = " · "
ATTEMPT_FILTER = ("^" + re.escape(PREFIX) + "(?:" + "|".join(map(re.escape, CHANNELS)) + ")"
                  + re.escape(SEPARATOR) + "(?:" + "|".join(map(re.escape, RESULTS)) + r")(?=\r?\n|$)")


def contact_attempt(text: str) -> tuple[str | None, str | None]:
    first_line = text.split("\n", 1)[0].removesuffix("\r")
    if not first_line.startswith(PREFIX):
        return None, None
    parts = first_line[len(PREFIX):].split(SEPARATOR)
    if len(parts) != 2 or parts[0] not in CHANNELS or parts[1] not in RESULTS:
        return None, None
    return parts[0], parts[1]


def attempt_channel(text: str) -> str | None:
    return contact_attempt(text)[0]
