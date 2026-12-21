from operational import supplier_statistics


def test_midnight_and_legacy_time_use_company_calendar():
    row = {"created_at": "2026-07-01T23:30:00Z", "items": [
        {"supplier_id": "a", "qty": 2, "received_qty": 2, "supplier_due": "2026-07-02",
         "received_at": "2026-07-02T09:00:00Z"},
        {"supplier_id": "a", "qty": 2, "received_qty": 2, "supplier_due": "2026-07-02",
         "received_at": "2026-07-02T23:30:00Z"},
    ]}
    lisbon = supplier_statistics([row], {"a"}, include_distribution=True)["a"]
    assert (lisbon["lead_median_days"], lisbon["sample"], lisbon["late"]) == (0.5, 2, 1)
    utc = supplier_statistics([row], {"a"}, include_distribution=True, time_zone="UTC")["a"]
    assert (utc["lead_median_days"], utc["sample"], utc["late"]) == (1, 2, 0)


def test_partial_or_invalid_data_cannot_inflate_punctuality():
    items = [
        {"received_qty": 1, "received_at": "2026-07-01"},
        {"received_qty": 2, "received_at": "not-a-date"},
        {"received_qty": 2, "received_at": "2026-06-30"},
        {"received_qty": 2, "received_at": "2026-07-01", "received_on": "2026-07-02"},
    ]
    order = {"created_at": "2026-07-01", "items": [
        {"supplier_id": "a", "supplier_due": "2026-07-01", "qty": 2, **item} for item in items
    ]}
    stats = supplier_statistics([order], {"a"}, include_distribution=True)["a"]
    assert (stats["lead_median_days"], stats["sample"], stats["late"]) == (1, 1, 1)
