import asyncio
from copy import deepcopy
from types import SimpleNamespace
import pytest

from inventory import StockConflict, apply_stock, empty_stock, milli, next_stock


def move(key, kind, amount, order=None):
    return {"request_id": key, "kind": kind, "quantity": amount, "order_id": order,
            "line_id": "line" if order else None, "actor_id": "alex", "at": "2026-12-21"}


def test_milli_requires_valid_decimal_granularity():
    assert milli("1.234") == 1234
    for invalid in ("0", "-1", "1.0001", "1000001", "Infinity", "NaN"):
        with pytest.raises(ValueError):
            milli(invalid)


def test_stock_boundaries_replay_and_location_locality():
    zero = empty_stock("sku", "one")
    incoming = move("one", "receive", 10_000)
    initial = next_stock(zero, incoming)
    assert next_stock(initial, incoming) is None
    with pytest.raises(StockConflict):
        next_stock(initial, {**incoming, "quantity": 7000})
    first = next_stock(initial, move("two", "reserve", 8000, "buyer"), 10)
    with pytest.raises(StockConflict):
        next_stock(first, move("three", "reserve", 3000, "other"), 10)
    with pytest.raises(StockConflict):
        next_stock(first, move("three", "adjust_out", 3000))
    with pytest.raises(StockConflict):
        next_stock(first, move("three", "release", 1000, "other"))
    with pytest.raises(StockConflict):
        next_stock(first, move("three", "reserve", 1500, "buyer"), 9)
    restored = next_stock(first, move("four", "release", 8000, "buyer"))
    assert restored["reserved"] == 0 and restored["on_hand"] == 10000 and restored["holds"] == []
    with pytest.raises(StockConflict):
        next_stock(empty_stock("sku", "two"), move("five", "reserve", 1, "buyer"), 1)


def test_concurrent_claims_retry_compare_and_swap():
    class RaceRepo:
        def __init__(self, value):
            self.value = value
            self.reads = 0
            self.barrier = asyncio.Event()
        async def find_one(self, _key):
            seen = deepcopy(self.value)
            self.reads += 1
            if self.reads < 2:
                await self.barrier.wait()
            else:
                self.barrier.set()
            return seen
        async def update_one(self, predicate, modification):
            if self.value["version"] != predicate["version"]:
                return SimpleNamespace(matched_count=0)
            self.value = {**self.value, **modification["$set"]}
            return SimpleNamespace(matched_count=1)

    async def race():
        base = empty_stock("sku", "loc")
        repo = RaceRepo(next_stock(base, move("initial", "receive", 1000)))
        results = await asyncio.gather(apply_stock(repo, base, move("left", "reserve", 1000, "buyerA"), 1),
                                       apply_stock(repo, base, move("right", "reserve", 1000, "buyerB"), 1),
                                       return_exceptions=True)
        assert sum(isinstance(x, StockConflict) for x in results) == 1
        assert repo.value["on_hand"] == repo.value["reserved"] == 1000
        assert len(repo.value["holds"]) == 1 and repo.reads == 3
    asyncio.run(race())
