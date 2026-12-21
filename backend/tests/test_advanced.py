import unittest
from advanced import attention, estimate, anomaly, line_reservation, returned_quantity, read_csv, make_token, token_hash
from operational import rules

class AdvancedTests(unittest.TestCase):
    def test_attention(self):
        order={"created_at":"2026-12-01T10:00:00Z","stage_entered_at":"2026-12-01T10:00:00Z","updated_at":"2026-12-10T10:00:00Z","status_id":"a","items":[{"name":"Porta","qty":10,"received_qty":4}]}
        flags=attention(order,"2026-12-21",{**rules({}),"stage_sla":{"a":5}})
        self.assertEqual({f["kind"] for f in flags},{"stale","sla","dependency"})
        self.assertEqual(flags[-1]["items"][0]["missing"],6)
        self.assertEqual(attention({**order,"is_closed":True},"2026-12-21",rules({})),[])

    def test_eta(self):
        history=[{"created_at":"2026-12-01","delivered_at":"2026-12-05"}]*5
        order={"created_at":"2026-12-19"}
        self.assertIsNone(estimate(order,history[:4],"2026-12-21"))
        self.assertEqual(estimate(order,history,"2026-12-21")["date"],"2026-12-23")
        self.assertTrue(estimate(order,history,"2026-12-24")["behind"])

    def test_reservation_and_return(self):
        self.assertEqual(line_reservation(10,8,3,5),5)
        self.assertEqual(returned_quantity(10,2,3),5)
        for args in [(10,8,3,6),(10,8,3,-1)]:
            with self.assertRaises(ValueError):
                line_reservation(*args)
        with self.assertRaises(ValueError):
            returned_quantity(10,8,3)

    def test_token_hash(self):
        raw,digest=make_token()
        self.assertEqual(token_hash(raw),digest)
        self.assertNotEqual(raw,digest)
        self.assertNotEqual(raw,make_token()[0])

    def test_csv_limit(self):
        self.assertEqual(read_csv(b"titulo;valor\nPorta;12,50")[0]["titulo"],"Porta")
        with self.assertRaises(ValueError):
            read_csv(b"other\nNo")
        with self.assertRaises(ValueError):
            read_csv(b"titulo\n"+b"abc\n"*101)

    def test_anomaly(self):
        i={"product_id":"a","qty":30,"unit_price":20}
        h=[{"items":[{"product_id":"a","qty":4}]}]*5
        self.assertIn("Preço",anomaly(i,{"price":10},h))
        self.assertIn("Quantidade",anomaly(i,{"price":10},h))
        self.assertIsNone(anomaly({"qty":1,"unit_price":10}, {"price":10}))

if __name__=="__main__":
    unittest.main()
