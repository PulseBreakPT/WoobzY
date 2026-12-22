import unittest
from operational import risk, rules, progress, validate_progress, supplier_statistics, similar, workload, success_status

class OperationalTests(unittest.TestCase):
    def test_partial(self):
        line = {"qty": 10, "received_qty": 7, "delivered_qty": 4}
        self.assertEqual(progress([line])[0]["delivered_qty"], 4)
        validate_progress(10, 7, 4)
        for qty, received, delivered in [(10, 11, 0), (10, 7, 8), (10, -1, 0), (10, float("nan"), 0)]:
            with self.assertRaises(ValueError):
                validate_progress(qty, received, delivered)

    def test_legacy_and_completion(self):
        self.assertEqual(progress([{"qty": 2}], True)[0]["received_qty"], 2)
        self.assertTrue(success_status({"name": "Entregue", "closed": True}))
        self.assertFalse(success_status({"name": "Cancelada", "closed": True}))
        self.assertEqual(risk({"is_closed": True}, "2026-12-21", rules({}))["level"], "none")

    def test_risk(self):
        o = {"due_date": "2026-12-22", "items": [{"qty": 2}], "assignee_id": "a"}
        self.assertEqual(risk(o, "2026-12-21", rules({}))["level"], "high")
        self.assertEqual(risk({**o, "delivery_completed": True}, "2026-12-21", rules({}))["level"], "none")
        self.assertEqual(risk({**o, "due_date": None}, "2026-12-21", rules({}))["level"], "attention")

    def test_similarity(self):
        self.assertTrue(similar("Porta de alumínio", "Porta de aluminio"))
        self.assertFalse(similar("Porta", "Janela"))
        self.assertFalse(similar("", ""))

    def test_supplier_and_load(self):
        line = {"qty": 2, "received_qty": 2, "supplier_id": "s", "supplier_due": "2026-12-20", "received_at": "2026-12-21T12:00:00Z"}
        self.assertEqual(supplier_statistics([{"items": [line]}], {"s"}), {"s":{"sample":1,"late":1,"lead_days_total":0,"lead_sample":0}})
        self.assertGreater(workload({"due_date":"2026-12-20", "items":[line]}, "2026-12-21"), workload({}, "2026-12-21"))

if __name__ == "__main__":
    unittest.main()

def test_supplier_pending_receipts_partition_and_scope():
    from operational import supplier_pending_receipts
    line = {"supplier_id":"one", "qty":3, "received_qty":1}
    orders = [{"items":[
        {**line,"supplier_due":"2026-12-20"},
        {**line,"supplier_due":"2026-12-21"},
        {**line,"supplier_due":"2026-02-30"},
        {**line,"supplier_id":"other"},
        {**line,"received_qty":3},
        {**line,"received_qty":-1},
    ]}, {"is_closed":True,"items":[line]}, {"delivery_completed":True,"items":[line]}]
    assert supplier_pending_receipts(orders,"one","2026-12-21") == {"lines":3,"late":1,"without_date":1}


def test_supplier_risk_only_tracks_suppliers_with_items_still_to_receive():
    from operational import risk, rules

    today = "2026-07-01"
    history = {"late": {"sample": 10, "late": 6}, "on-time": {"sample": 10, "late": 0}}
    order = {"due_date": "2026-07-05", "assignee_id": "someone", "items": [
        {"supplier_id": "late", "qty": 2, "received_qty": 2},
        {"supplier_id": "on-time", "qty": 2, "received_qty": 1},
    ]}
    assert risk(order, today, rules({}), history)["level"] == "none"
    order["items"][0]["received_qty"] = 1
    assert risk(order, today, rules({}), history)["reason"] == "Fornecedor com histórico de receções em atraso"
    order["items"][0]["received_qty"] = 2
    order["items"][1]["received_qty"] = 2
    assert risk(order, today, rules({}), history)["level"] == "none"
