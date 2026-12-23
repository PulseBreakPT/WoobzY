"""Uma operação, uma transação: encomenda, stock, pagamento e histórico gravam juntos ou não gravam.

Na demonstração cada pedido trabalha sobre uma cópia que só é guardada se correr bem, por isso
não precisa de transação. Em produção exige MongoDB com transações (replica set)."""
import asyncio
import random
from contextvars import ContextVar
from functools import wraps

from fastapi import HTTPException

from runtime_mode import MODE

_session = ContextVar("cais_db_session", default=None)
_capable = {"transactions": MODE == "demo"}


def session_args() -> dict:
    session = _session.get()
    return {"session": session} if session is not None else {}


def stock_enabled() -> bool:
    """O stock só fica ligado onde uma falha a meio não o pode deixar errado."""
    return _capable["transactions"]


async def detect_transactions():
    if MODE != "live":
        return
    from core import client
    hello = await client.admin.command("hello")
    _capable["transactions"] = bool(hello.get("setName")) or hello.get("msg") == "isdbgrid"


def atomic(handler):
    """Repete a operação completa quando outra gravação lhe toca ao mesmo tempo."""
    @wraps(handler)
    async def run(*args, **kwargs):
        if MODE != "live" or not _capable["transactions"] or _session.get() is not None:
            return await handler(*args, **kwargs)
        from core import client
        from pymongo.errors import PyMongoError
        for attempt in range(8):
            async with await client.start_session() as session:
                token = _session.set(session)
                try:
                    async with session.start_transaction():
                        return await handler(*args, **kwargs)
                except PyMongoError as error:
                    if not error.has_error_label("TransientTransactionError"):
                        raise
                    if attempt == 7:
                        raise HTTPException(409, "Outra pessoa gravou ao mesmo tempo. Atualize e tente novamente.") from error
                finally:
                    _session.reset(token)
            await asyncio.sleep(random.uniform(0.01, 0.04) * 2 ** min(attempt, 4))
    return run
