"""Mongo-compatible, request-local demo storage. Never connects to a server."""
from contextvars import ContextVar


class IsolatedStore:
    def __init__(self):
        self.current = ContextVar("cais_sandbox")

    def __getitem__(self, name):
        return self.current.get()[name]

    def __getattr__(self, name):
        return self[name]


store = IsolatedStore()
