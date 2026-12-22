import unittest
from commercial import cents, payment_balance, payment_summary, location_name
from operational import supplier_statistics, risk, rules
from commercial_pdf import make_pdf

class CommercialTests(unittest.TestCase):
    def test_rounding(self):
        self.assertEqual(cents("10.005"), 1001)
        self.assertEqual(cents("0.29"), 29)

    def test_payment_and_refund(self):
        self.assertEqual(payment_balance(10, 0, 400, "payment"), 400)
        self.assertEqual(payment_balance(10, 400, 200, "refund"), 200)
        for args in [(10, 0, 1, "refund"), (10, 900, 101, "payment"), (10, 0, 0, "payment")]:
            with self.assertRaises(ValueError):
                payment_balance(*args)

    def test_summary(self):
        self.assertEqual(payment_summary({"total": 12.50, "paid_cents": 500}), {"total_cents":1250,"paid_cents":500,"outstanding_cents":750,"status":"partial"})
        self.assertEqual(payment_summary({"total":1,"paid_cents":100})["status"],"paid")
        self.assertEqual(payment_summary({"total":1})["status"],"unpaid")

    def test_block_and_supplier_lead(self):
        self.assertEqual(risk({"blocked":True,"blocked_reason":"A aguardar stock","delivery_completed":True},"2026-12-21",rules({}))["level"],"high")
        item={"qty":3,"received_qty":3,"supplier_id":"a","received_at":"2026-12-21T11:00:00Z","received_on":"2026-12-21","supplier_due":"2026-12-20"}
        result=supplier_statistics([{"created_at":"2026-12-18T12:00:00Z","items":[item]}],{"a"})["a"]
        self.assertEqual((result["lead_sample"],result["lead_days_total"],result["late"]),(1,3,1))
        self.assertEqual(location_name({"locations":[{"id":"a","name":"Faro"}]},"a"),"Faro")

    def test_pdf(self):
        record={"number":"ORC-001","title":"Porta <especial> & acessórios","items":[{"name":"Artigo ("+str(i)+")","qty":2,"unit_price":3.25} for i in range(100)],"total":650}
        pdf=make_pdf({"name":"Empresa & Filhos"},record,"Orçamento")
        self.assertTrue(pdf.startswith(b"%PDF-"))
        self.assertGreater(len(pdf),5000)
        self.assertIn(b"%%EOF",pdf)

if __name__=="__main__":
    unittest.main()

def test_outstanding_query_matches_integer_balances_for_open_orders():
    from mongomock import MongoClient
    from commercial import outstanding_cents_expr, outstanding_orders_filter, payment_summary

    rows = MongoClient().demo.orders
    # Cent amounts that lose precision in binary multiplication, partial and
    # overpaid historical rows, and a closed record must not leak into the queue.
    rows.insert_many([
        {"id":"cents", "total":0.29, "is_closed":False},
        {"id":"full", "total":113.80, "paid_cents":11380, "is_closed":False},
        {"id":"partial", "total":368.8, "paid_cents":20000, "is_closed":False},
        {"id":"closed", "total":0.58, "is_closed":True},
        {"id":"credit", "total":0.24, "paid_cents":25, "is_closed":False},
    ])
    pending = list(rows.find(outstanding_orders_filter()))
    assert {row["id"] for row in pending} == {"cents", "partial"}
    result = list(rows.aggregate([{"$match": outstanding_orders_filter()},
        {"$group":{"_id":None, "total":{"$sum":outstanding_cents_expr()}}}]))
    assert result[0]["total"] == sum(payment_summary(row)["outstanding_cents"] for row in pending) == 16909


def test_pdf_subtotal_uses_decimal_rounding():
    from commercial_pdf import subtotal_cents
    assert subtotal_cents({"qty": .011, "unit_price": 5}) == 6
    assert subtotal_cents({"qty": .125, "unit_price": 80.6}) == 1008
