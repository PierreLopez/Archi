from decimal import Decimal as D

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from app.fees import FeeBand, FeeSettings, calculate_fees

BANDS = [
    {"min_area_m2": "0", "design": "0.08", "consultation": "0.11", "full": "0.15"},
    {"min_area_m2": "50", "design": "0.07", "consultation": "0.10", "full": "0.13"},
    {"min_area_m2": "100", "design": "0.06", "consultation": "0.09", "full": "0.12"},
    {"min_area_m2": "200", "design": "0.05", "consultation": "0.08", "full": "0.10"},
]
GRID = [FeeBand.model_validate(band) for band in BANDS]
ID = "11111111-1111-1111-1111-111111111111"
URL = f"/api/projects/{ID}/initial-estimate"
HEADERS = {"Authorization": "Bearer architect"}


@pytest.mark.parametrize("surface,mission,rate", [
    ("49.99", "design", "0.08"), ("50", "design", "0.07"), ("99.99", "full", "0.13"),
    ("100", "consultation", "0.09"), ("199.99", "full", "0.12"), ("200", "full", "0.10"),
])
def test_grid_thresholds_and_missions(surface, mission, rate):
    result = calculate_fees(FeeSettings(mission=mission, mode="grid"), D(surface),
                            D("100000"), D("0.20"), GRID, "default")
    assert result.effective_rate == D(rate)
    assert result.amount_ht == D("100000") * D(rate)
    assert result.amount_ttc == result.amount_ht + result.vat


def test_custom_rate_rounding_and_zero_budget_manual():
    precise = FeeSettings(mission="design", mode="rate", rate="0.5")
    result = calculate_fees(precise, D(80), D("1.01"), D("0.20"), GRID, "default")
    assert (result.amount_ht, result.vat, result.amount_ttc) == (D("0.51"), D("0.10"), D("0.61"))
    manual = FeeSettings(mission="full", mode="manual", amount_ht="80")
    result = calculate_fees(manual, D(80), D("0"), D("0.10"), GRID, "default")
    assert result.amount_ht == D(80) and result.amount_ttc == D(88) and result.effective_rate is None


@pytest.mark.parametrize("mission,expected,extra", [
    ("sketch", "2200.00", "0.00"), ("permit", "3850.00", "0.00"),
    ("project", "10200.00", "3600.00"), ("full", "17000.00", "6000.00"),
])
def test_atelier_applies_mission_share_and_selected_supplements(mission, expected, extra):
    settings = FeeSettings(mission=mission, mode="atelier", atelier={"pool": True, "terrace": True, "permit_share": ".35"})
    fees = calculate_fees(settings, D(80), D(100000), D(".20"), GRID, "default")
    assert fees.amount_ht == D(expected) and fees.atelier_breakdown.supplements_ht == D(extra)
    assert fees.atelier_breakdown.full_rate == D(".11") and fees.settings.atelier.full_rate is None
    assert fees.amount_ttc == D(expected) * D("1.2")


def test_atelier_adjusts_its_default_by_work_type_and_preserves_an_explicit_rate_and_supplement():
    starting = FeeSettings(mission="project", mode="atelier", atelier={"terrace": True})
    first = calculate_fees(starting, D(80), D(100000), D(".20"), GRID, "default", work_type="heavy_restructuring")
    assert first.amount_ht == D("7800.00") and first.atelier_breakdown.full_rate == D(".12")
    second = calculate_fees(first.settings, D(80), D(120000), D(".20"), GRID, "default", work_type="full_renovation")
    assert second.amount_ht == D("8520.00") and second.atelier_breakdown.supplements_ht == D("600.00")
    preferred = starting.model_copy(update={"atelier": starting.atelier.model_copy(update={"full_rate": D(".10")})})
    custom = calculate_fees(preferred, D(80), D(120000), D(".20"), GRID, "default", work_type="heavy_restructuring")
    assert custom.amount_ht == D("7800.00") and custom.atelier_breakdown.full_rate == D(".10")


@pytest.mark.parametrize("settings", [
    {"mission": "unknown", "mode": "grid"},
    {"mission": "full", "mode": "rate"},
    {"mission": "full", "mode": "manual", "amount_ht": -1},
    {"mission": "full", "mode": "grid", "rate": "0"},
    {"mission": "full", "mode": "manual", "amount_ht": "10", "rate": "0.15"},
])
def test_invalid_fee_modes(settings):
    with pytest.raises(ValueError):
        FeeSettings.model_validate(settings)


@pytest.fixture
def scenario(monkeypatch):
    draft = {"status": "draft", "work_type": "full_renovation", "finish_level": "standard", "initial_condition": "fair"}
    project = {"address": "Rue fictive, 75001 Paris", "area_m2": "80", "estimate": draft}
    rules = {
        "prices": [draft | {"price": "1200"}], "fees": BANDS,
        "vat_rate": "0.20", "grid_weight": "0.70", "minimum_score": "0.60", "reference_limit": 5,
        "weights": {"work_type": "0.30", "finish_level": "0.25", "area": "0.20",
                    "initial_condition": "0.15", "location": "0.10"},
    }
    versions = []

    def upstream(method, path, token, **kwargs):
        assert token == "architect"
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": ID})
        if path == "/rest/v1/projects":
            return httpx.Response(200, json=[project])
        if path == "/rest/v1/default_rules":
            return httpx.Response(200, json=[{"rules": rules}])
        if path in ("/rest/v1/architect_rules", "/rest/v1/cost_references"):
            return httpx.Response(200, json=[])
        assert path == "/rest/v1/estimate_versions"
        return httpx.Response(200, json=versions[-1:])

    def persist(project_id, actor, inputs, snapshot, base_version_id):
        assert str(project_id) == ID and actor == ID
        assert base_version_id == (versions[-1]["id"] if versions else None)
        versions.append({"id": len(versions) + 1, "inputs": inputs.model_dump(mode="json"), "result": snapshot})
        return True

    monkeypatch.setattr(main, "supabase_request", upstream)
    monkeypatch.setattr(main, "save_version", persist)
    api = TestClient(main.app)
    return lambda data, headers=None: api.post(URL, headers=HEADERS | (headers or {}), json=data), versions, rules, project


def test_atelier_default_is_saved_once_and_manual_can_return_to_it(scenario):
    post, versions, _, _ = scenario
    web = {"X-Archi-Atelier": "true"}
    initial = post({}, web).json()
    assert initial["fees"]["settings"]["mode"] == "atelier" and initial["fees"]["amount_ht"] == "10560.00"
    assert post({}, web).json() == initial and len(versions) == 1
    options = initial["fees"]["settings"]["atelier"] | {"pool": True}
    post({"fee_settings": {"mission": "project", "mode": "manual", "amount_ht": "8000", "atelier": options}})
    assert post({"manual_price": "1250"}).json()["fees"]["decision_required"]
    restored = post({"fee_decision": {"choice": "automatic", "budget_ht": "100000"}}).json()
    assert restored["fees"]["settings"]["mode"] == "atelier"
    assert restored["fees"]["amount_ht"] == "9600.00"
    assert versions[0]["result"] == initial


def test_existing_estimate_without_fees_is_not_changed_by_opening_it(scenario):
    post, versions, _, _ = scenario
    existing = post({}).json()
    assert "fees" not in existing
    assert post({}, {"X-Archi-Atelier": "true"}).json() == existing
    assert len(versions) == 1


def test_fee_only_edit_does_not_recalculate_work_tariff(scenario):
    post, versions, rules, _ = scenario
    before = post({}).json()
    assert before["budget_ht"] == "96000.00"
    rules["prices"][0]["price"] = "1900"
    result = post({"fee_settings": {"mission": "full", "mode": "grid"}}).json()
    assert result["budget_ht"] == before["budget_ht"]
    assert result["fees"]["amount_ht"] == "12480.00"
    assert result["fees"]["vat"] == "2496.00"
    assert result["fees"]["effective_rate"] == "0.13"
    assert versions[0]["result"] == before


def test_custom_rate_tracks_the_updated_budget_and_vat(scenario):
    post, _, _, _ = scenario
    result = post({"fee_settings": {"mission": "design", "mode": "rate", "rate": "0.1"}}).json()
    assert result["fees"]["amount_ht"] == "9600.00"
    result = post({"manual_price": "1250", "vat_rate": "0.1"}).json()
    assert result["budget_ht"] == "100000.00"
    assert result["fees"]["amount_ht"] == "10000.00"
    assert result["fees"]["vat"] == "1000.00"


@pytest.mark.parametrize("decision,amount,mode", [("keep", "8000.00", "manual"), ("automatic", "13000.00", "grid")])
def test_manual_amount_requires_choice_on_new_budget(scenario, decision, amount, mode):
    post, _, _, _ = scenario
    initial = post({"fee_settings": {"mission": "full", "mode": "manual", "amount_ht": "8000"}}).json()
    assert initial["fees"]["amount_ht"] == "8000.00"
    unchanged = post({"vat_rate": "0.10"}).json()
    assert unchanged["fees"]["amount_ht"] == "8000.00" and unchanged["fees"]["vat"] == "800.00"
    waiting = post({"manual_price": "1250"}).json()
    assert waiting["fees"]["decision_required"] is True
    assert waiting["fees"]["amount_ht"] is None
    assert post({}).json()["fees"]["decision_required"] is True
    stale = post({"fee_decision": {"choice": decision, "budget_ht": "96000"}})
    assert stale.status_code == 409
    final = post({"fee_decision": {"choice": decision, "budget_ht": "100000"}}).json()
    assert final["budget_ht"] == "100000.00"
    assert final["fees"]["decision_required"] is False
    assert final["fees"]["amount_ht"] == amount
    assert final["fees"]["settings"]["mode"] == mode


def test_grid_rate_tracks_surface_band(scenario):
    post, _, _, project = scenario
    assert post({"fee_settings": {"mission": "consultation", "mode": "grid"}}).json()["fees"]["effective_rate"] == "0.10"
    project["area_m2"] = "100"
    result = post({}).json()
    assert result["budget_ht"] == "120000.00" and result["fees"]["amount_ht"] == "10800.00"


def test_version_conflict_does_not_return_unstored_result(scenario, monkeypatch):
    post, versions, _, _ = scenario
    first = post({}).json()

    def lost_race(project_id, actor, inputs, snapshot, base_version_id):
        assert base_version_id == versions[0]["id"]
        assert snapshot["fees"]["amount_ht"] == "12480.00"
        return False

    monkeypatch.setattr(main, "save_version", lost_race)
    result = post({"fee_settings": {"mission": "full", "mode": "grid"}})
    assert result.status_code == 409
    assert result.json()["detail"]["code"] == "draft_changed"
    assert post({}).json() == first
