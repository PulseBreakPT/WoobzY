import re

from contact_search import catalog_query


def test_matches_phone_independent_of_separators_and_keeps_older_search():
    q = catalog_query("customers", "912345678")
    assert q["$or"][0] == {"$and": [{"search": {"$regex": "912345678"}}]}
    phone = q["$or"][1]["phone"]["$regex"]
    for number in ("912345678", "+351 912 345 678", "(912) 345-678", "912.345.678"):
        assert re.search(phone, number)
    assert not re.search(phone, "912 345 679")
    assert catalog_query("suppliers", "(912) 345-678")["$or"][1]["phone"]["$regex"] == phone


def test_explicit_tax_number_does_not_match_phone_or_product_references():
    result = catalog_query("customers", "PT 123 456 789")
    tax = result["tax_id"]["$regex"]
    assert re.search(tax, "pt123456789")
    assert re.search(tax, "123-456-789")
    assert not re.search(tax, "00123456789")
    assert catalog_query("products", "0123456789012") == {"$and": [{"search": {"$regex": "0123456789012"}}]}


def test_only_phone_characters_and_bounded_length_are_interpreted_as_numbers():
    for value in ("12345", "1234567890123456", "123.*456", "Obra 123456789", "8000-001 Faro"):
        assert "$or" not in catalog_query("customers", value)
    assert catalog_query("suppliers", "   ") == {}
