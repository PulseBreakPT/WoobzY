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


def test_order_contact_lookup_preserves_text_and_bounds_literal_queries():
    from contact_search import order_search_parts
    from mongomock import MongoClient
    c = MongoClient().demo.orders
    c.insert_many([
        {"tenant_id": "a", "id": "one", "search": "encomenda artigo", "customer_contact": {"phone": "+351 912 345 678", "email": "Tiago.Exemplo@example.test"}},
        {"tenant_id": "b", "id": "other", "search": "encomenda artigo", "customer_contact": {"phone": "912345678", "email": "Tiago.Exemplo@example.test"}},
        {"tenant_id": "a", "id": "two", "search": "encomenda artigo", "customer_contact": {"phone": "912345679", "email": "TiagoXExemplo@example.test"}},
    ])
    for value in ("912-345-678", "TIAGO.EXEMPLO@example.test"):
        query = {"$and": [{"tenant_id": "a"}, *order_search_parts(value)]}
        assert [row["id"] for row in c.find(query)] == ["one"]
    for value in ("91234", "912.*678", "Tiago.*@example.test"):
        query = {"$and": [{"tenant_id":"a"}, *order_search_parts(value)]}
        assert c.count_documents(query) == 0
    assert c.count_documents({"$and":[{"tenant_id":"a"},*order_search_parts("encomenda artigo")]}) == 2
