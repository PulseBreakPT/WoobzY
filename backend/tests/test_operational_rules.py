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
