from decimal import Decimal as D
from uuid import uuid4

import pytest

from app.corrections import LotRule
from app.estimation import Criteria, Reference, Rules
from app.work_lots import LotSheet, UnresolvedAllocation, apply_lot_sheet, propose_lots
from test_corrections import HEADERS, URL, scenario  # noqa: F401

KIND = "full_renovation"
CRITERIA = Criteria(area_m2="80", address="75001 Paris", work_type=KIND,
                    finish_level="standard", initial_condition="fair")
VALUES = Rules(
    prices=[], vat_rate=".20", grid_weight=".70", minimum_score=".60", reference_limit=5,
    weights={"work_type": ".30", "finish_level": ".25", "area": ".20", "initial_condition": ".15", "location": ".10"},
)
WEIGHTS = [
    LotRule(key="electricity", name="Électricité", weights={KIND: ".40"}),
    LotRule(key="plumbing", name="Plomberie", weights={KIND: ".60"}),
]
PRIOR = {"budget_ht": "96000.00", "price_per_m2_ht": "1200.00", "vat_rate": "0.20"}


def reference(id, area, costs):
    return Reference(
        id=id, name=id, area_m2=area, completed_on="2025-01-03", work_type=KIND,
        finish_level="standard", initial_condition="fair", municipality="Paris",
        department="75", region="Île-de-France", lot_costs=costs,
    )


def item(name, quantity, unit_price):
    return {"id": str(uuid4()), "name": name, "quantity": quantity, "unit_price_ht": unit_price}


def edit(version, lots, comment=""):
    return {"request_id": str(uuid4()), "base_version_id": version, "lots": lots, "comment": comment}


def test_vat_follows_item_then_lot_then_project_and_pins_versions(scenario):
    _, post, versions = scenario
    initial = post({}).json()
    lots = [
        {"key": "electricity", "name": "Électricité", "amount_ht": "0", "mode": "items", "vat_rate": "0.10",
         "items": [item("Installations", "1", "1000"), item("Équipement", "5", "100") | {"vat_rate": "0.055"}]},
        {"key": "plumbing", "name": "Plomberie", "amount_ht": "1000"},
    ]
    response = post({"lot_sheet": edit(initial["version"]["id"], lots)})
    assert response.status_code == 200
    saved = response.json()
    assert saved["budget_ht"] == "2500.00"
    assert saved["vat"] == "327.50"
    assert saved["budget_ttc"] == "2827.50"
    assert {D(row["rate"]): D(row["base_ht"]) for row in saved["vat_breakdown"]} == {
        D(".055"): D("500"), D(".1"): D("1000"), D(".2"): D("1000"),
    }
    updated = post({"vat_rate": "0.10"}).json()
    assert updated["vat"] == "227.50"
    assert versions[-2]["result"]["vat"] == "327.50"
    correction = {"request_id": str(uuid4()), "base_version_id": updated["version"]["id"],
                  "target": "budget", "amount_ht": "5000.00"}
    adjusted = post({"correction": correction}).json()
    assert adjusted["vat"] == "455.00"
    assert adjusted["lots"][0]["prorate_item_vat"] is True


def test_zero_rate_and_rounding_by_rate():
    lots = [{"key": key, "name": key, "amount_ht": "0.03", "vat_rate": rate}
            for key, rate in (("a", "0.1"), ("b", "0.10"), ("c", "0"))]
    saved = apply_lot_sheet(PRIOR, LotSheet.model_validate(edit(1, lots)), CRITERIA, None)
    assert saved["vat"] == "0.01"
    assert saved["budget_ttc"] == "0.10"
    assert {D(row["rate"]) for row in saved["vat_breakdown"]} == {D(0), D(".10")}
    lots[0]["vat_rate"] = "1.01"
    with pytest.raises(ValueError):
        LotSheet.model_validate(edit(1, lots))


def test_reference_priority_weighted_price_and_fallback_residual():
    refs = [
        reference("A", "80", {"electricity": {"final_ht": "4000", "quotes_ht": "6000", "retained_ht": "8000"}}),
        reference("B", "40", {"electricity": {"quotes_ht": "2400", "retained_ht": "2000"}}),
        reference("C", "80", {"electricity": {"retained_ht": "4800"}}),
    ]
    plan = propose_lots(CRITERIA, D("10000"), WEIGHTS, VALUES, refs)
    selected = plan.references["electricity"]
    assert [(ref.id, ref.source) for ref in selected] == [("A", "final"), ("C", "retained"), ("B", "quotes")]
    assert selected[0].date.isoformat() == "2025-01-03"
    expected = ((D(50) * D(1) + D(60) * D(1) + D(60) * D(".9")) / D("2.9") * 80).quantize(D(".01"))
    assert [lot.amount_ht for lot in plan.lots] == [expected, D("10000") - expected]
    assert plan.conflict is None
    fallback = propose_lots(CRITERIA, D("10000.01"), WEIGHTS, VALUES, [])
    assert [lot.amount_ht for lot in fallback.lots] == [D("4000.00"), D("6000.01")]


@pytest.mark.parametrize("price,problem", [("11000", "references_exceed_budget"), ("1000", "no_residual_weight")])
def test_unallocated_budget_requires_an_explicit_change(price, problem):
    refs = [reference("A", "80", {"electricity": {"final_ht": price}, "plumbing": {"final_ht": "0"}})]
    plan = propose_lots(CRITERIA, D("10000"), WEIGHTS, VALUES, refs)
    assert plan.conflict == problem
    lots = [lot.model_dump(mode="json") for lot in plan.lots]
    with pytest.raises(UnresolvedAllocation):
        apply_lot_sheet(PRIOR, LotSheet.model_validate(edit(1, lots)), CRITERIA, plan)
    lots[0]["amount_ht"] = "9000"
    assert apply_lot_sheet(PRIOR, LotSheet.model_validate(edit(1, lots)), CRITERIA, plan)["budget_ht"] == "9000.00"


def test_api_creates_one_version_and_reuses_fee_calculation(scenario):
    api, post, versions = scenario
    before = post({"fee_settings": {"mode": "grid", "mission": "full"}}).json()
    assert before["lot_options"][0]["amount_ht"] == "38400.00"
    lots = [
        {"key": "electricity", "name": "Électricité", "amount_ht": "38400", "mode": "items",
         "items": [item("Prise", "2.5", "150.00"), item("Arrondi", "1.5", "0.01")]},
        {"key": "custom", "name": "Échafaudage", "amount_ht": "200.00", "mode": "total",
         "items": [item("Ancien poste", "9", "600")]},
    ]
    body = {"lot_sheet": edit(before["version"]["id"], lots, "Visite du mercredi")}
    response = post(body)
    assert response.status_code == 200
    saved = response.json()
    assert saved["budget_ht"] == "575.02" and saved["budget_ttc"] == "690.02"
    assert saved["price_per_m2_ht"] == "7.19" and saved["fees"]["amount_ht"] == "74.75"
    assert [lot["amount_ht"] for lot in saved["lots"]] == ["375.02", "200.00"]
    assert saved["lots"][1]["items"] == []
    assert post(body).json()["version"] == saved["version"]
    assert len(versions) == 2 and versions[0]["result"]["budget_ht"] == "96000.00"
    assert post({}).json()["lots"] == saved["lots"]
    history = api.get(f"{URL}/estimate-versions", headers=HEADERS).json()["versions"]
    assert [(row["target"], row["comment"]) for row in history] == [("lots", "Visite du mercredi")]


def test_empty_saved_list_stays_empty_and_manual_fee_requires_choice(scenario):
    _, post, _ = scenario
    before = post({"fee_settings": {"mode": "manual", "mission": "full", "amount_ht": "1000"}}).json()
    saved = post({"lot_sheet": edit(before["version"]["id"], [])}).json()
    assert saved["lot_options"] == [] and saved["budget_ht"] == "0.00"
    assert saved["fees"]["decision_required"]
    after = post({"fee_decision": {"choice": "keep", "budget_ht": "0"}}).json()
    assert after["fees"]["amount_ht"] == "1000.00"
    assert post({}).json()["lot_options"] == []


def test_a_global_correction_preserves_unchanged_details_and_versions_changed_ones(scenario):
    _, post, _ = scenario
    initial = post({}).json()
    entry = {"key": "custom", "name": "Volets", "amount_ht": "0", "mode": "items",
             "items": [item("Installation", "2", "100")]}
    detailed = post({"lot_sheet": edit(initial["version"]["id"], [entry])}).json()
    same = post({"correction": {
        "request_id": str(uuid4()), "base_version_id": detailed["version"]["id"], "target": "budget", "amount_ht": "200",
    }}).json()
    assert same["lots"][0]["mode"] == "items"
    changed = post({"correction": {
        "request_id": str(uuid4()), "base_version_id": same["version"]["id"], "target": "budget", "amount_ht": "210",
    }}).json()
    assert changed["lots"][0]["mode"] == "total"
    assert changed["lots"][0]["items"] == detailed["lots"][0]["items"]
    restored = post({"lot_sheet": edit(changed["version"]["id"], changed["lots"])}).json()
    assert restored["budget_ht"] == "210.00"
    assert restored["lots"][0]["items"][0]["name"] == "Installation"


def test_combined_catalogue_lot_uses_only_complete_legacy_costs_with_provenance():
    weights = [
        LotRule(key="building_services", name="CVC, plomberie", weights={KIND: ".4"}),
        WEIGHTS[0].model_copy(update={"weights": {KIND: D(".6")}}),
    ]
    refs = [
        reference("complete", "80", {"plumbing": {"final_ht": "3000"}, "hvac": {"quotes_ht": "1400"}}),
        reference("incomplete", "80", {"plumbing": {"final_ht": "1200"}}),
    ]
    result = propose_lots(CRITERIA, D("10000"), weights, VALUES, refs)
    assert [lot.amount_ht for lot in result.lots] == [D("4400.00"), D("5600.00")]
    used, = result.references["building_services"]
    assert used.id == "complete" and used.combined_sources == ["final", "quotes"]
    current = reference("new", "80", refs[0].model_dump()["lot_costs"] |
                        {"building_services": {"final_ht": "5000"}})
    direct = propose_lots(CRITERIA, D("10000"), weights, VALUES, [current])
    assert direct.lots[0].amount_ht == D("5000.00")
    assert direct.references["building_services"][0].combined_sources is None
