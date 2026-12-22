from decimal import Decimal

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from app.estimation import Criteria, MissingTariff, Reference, Rules, initial_estimate

DEC = Decimal
PROJECT = "11111111-1111-1111-1111-111111111111"
URL = f"/api/projects/{PROJECT}/initial-estimate"
AUTH = {"Authorization": "Bearer architect"}
DRAFT = {"status": "draft", "work_type": "full_renovation", "finish_level": "standard",
         "initial_condition": "fair"}
DATA = {"address": "Rue fictive, 75001 Paris", "area_m2": "80"}
CRITERIA = Criteria.model_validate(DRAFT | DATA)
RULES = Rules.model_validate({
    "prices": [DRAFT | {"price": "1200"}],
    "vat_rate": "0.20", "grid_weight": "0.70", "minimum_score": "0.60", "reference_limit": 5,
    "weights": {"work_type": "0.30", "finish_level": "0.25", "area": "0.20",
                "initial_condition": "0.15", "location": "0.10"},
})
REFERENCE = {"id": "a", "name": "Atelier test", "completed_on": "2022-01-02", "area_m2": "80",
             "municipality": "Paris", "department": "75", "region": "Île-de-France",
             "final_ht": "112000", "quotes_ht": "128000", "retained_ht": "130000"}


def test_default_example_and_tax():
    row = Reference.model_validate(DRAFT | REFERENCE)
    result = initial_estimate(CRITERIA, RULES, [row], "default")
    assert result.price_per_m2_ht == DEC("1260.00")
    assert result.budget_ht == DEC("100800.00")
    assert result.vat == DEC("20160.00")
    assert result.budget_ttc == DEC("120960.00")
    assert result.comparables[0].source == "final"
    assert result.comparables[0].date.isoformat() == "2022-01-02"
    historical = RULES.model_copy(update={"prices": [RULES.prices[0].model_copy(update={"price": DEC("1800")})]})
    row = row.model_copy(update={"final_ht": DEC("160000")})
    assert initial_estimate(CRITERIA, historical, [row], "default").budget_ht == DEC("148800.00")


def test_weighted_average_and_cost_priority_with_zero():
    first = Reference.model_validate(DRAFT | REFERENCE)
    second = Reference.model_validate(DRAFT | REFERENCE | {
        "id": "b", "area_m2": "40", "final_ht": None, "quotes_ht": "60000",
    })
    zero = second.model_copy(update={"id": "c", "final_ht": DEC(0)})
    result = initial_estimate(CRITERIA, RULES, [second, first], "default")
    expected = ((DEC(1400) + DEC(1500) * DEC("0.90")) / DEC("1.90")).quantize(DEC(".01"))
    assert result.comparable_price == expected
    assert [row.source for row in result.comparables] == ["final", "quotes"]
    assert initial_estimate(CRITERIA, RULES, [zero], "default").comparables[0].cost_ht == 0


def test_references_screened_and_ties_sorted_stably():
    reference = Reference.model_validate(DRAFT | REFERENCE)
    candidates = [reference.model_copy(update={"id": str(i)}) for i in reversed(range(6))]
    no_area = reference.model_copy(update={"area_m2": None})
    low_score = Reference(id="low", name="Incomplet", area_m2=DEC("80"), final_ht=DEC("120000"))
    result = initial_estimate(CRITERIA, RULES, [low_score, no_area, *candidates], "personal")
    assert [row.id for row in result.comparables] == ["0", "1", "2", "3", "4"]


def test_grid_fallback_missing_manual_and_rounding():
    grid = initial_estimate(CRITERIA, RULES, [], "default")
    assert grid.source == "grid" and grid.grid_weight == 1
    assert grid.budget_ht == DEC("96000.00")
    missing = CRITERIA.model_copy(update={"work_type": "refresh"})
    with pytest.raises(MissingTariff):
        initial_estimate(missing, RULES, [], "default")
    manual = initial_estimate(missing.model_copy(update={"area_m2": DEC("1.25")}),
                              RULES, [], "default", DEC("1.02"), DEC("0.5"))
    assert (manual.budget_ht, manual.vat, manual.budget_ttc) == (DEC("1.28"), DEC("0.64"), DEC("1.92"))


def test_private_endpoint_persists_snapshot_and_reuses_it_until_input_changes(monkeypatch):
    projects = DATA | {"estimate": DRAFT}
    versions = []

    def upstream(method, path, token, **kwargs):
        assert token == "architect"
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        if path == "/rest/v1/projects":
            return httpx.Response(200, json=[projects])
        if path == "/rest/v1/default_rules":
            return httpx.Response(200, json=[{"rules": RULES.model_dump(mode="json")}])
        if path in ("/rest/v1/architect_rules", "/rest/v1/cost_references"):
            return httpx.Response(200, json=[])
        assert path == "/rest/v1/estimate_versions"
        return httpx.Response(200, json=versions[:1])

    def persist(project_id, actor, inputs, snapshot, base_version_id):
        assert str(project_id) == PROJECT and actor == "architect"
        assert base_version_id == (versions[0]["id"] if versions else None)
        versions.insert(0, {"id": len(versions) + 1, "inputs": inputs.model_dump(mode="json"), "result": snapshot})
        return True

    monkeypatch.setattr(main, "supabase_request", upstream)
    monkeypatch.setattr(main, "save_version", persist)
    client = TestClient(main.app)
    assert client.post(URL, json={}).status_code == 401
    first = client.post(URL, headers=AUTH, json={})
    assert first.json()["budget_ht"] == "96000.00"
    assert versions[0]["result"]["rules"]["prices"][0]["price"] == "1200"
    assert client.post(URL, headers=AUTH, json={}).json() == first.json()
    assert len(versions) == 1
    projects["area_m2"] = "100"
    assert client.post(URL, headers=AUTH, json={}).json()["budget_ht"] == "120000.00"
    assert len(versions) == 2 and versions[1]["result"]["budget_ht"] == "96000.00"
    projects["estimate"] = DRAFT | {"finish_level": "economy"}
    assert client.post(URL, headers=AUTH, json={}).json()["detail"]["code"] == "tariff_missing"
    assert client.post(URL, headers=AUTH, json={"manual_price": "500", "vat_rate": "0.1"}).json()["budget_ttc"] == "55000.00"


def test_incomplete_or_inaccessible_project_never_runs_estimate(monkeypatch):
    project_rows = [{"area_m2": "80", "address": "Paris", "estimate": DRAFT | {"finish_level": None}}]

    def upstream(method, path, token, **kwargs):
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        assert path == "/rest/v1/projects"
        return httpx.Response(200, json=project_rows)

    monkeypatch.setattr(main, "supabase_request", upstream)
    client = TestClient(main.app)
    assert client.post(URL, headers=AUTH, json={}).json()["detail"]["code"] == "criteria_missing"
    project_rows.clear()
    assert client.post(URL, headers=AUTH, json={}).status_code == 404


def test_writer_uses_server_credentials_and_verified_identity(monkeypatch):
    def write(url, *, headers, timeout, json):
        assert url == "https://local.test/rest/v1/rpc/save_initial_estimate"
        assert headers == {"apikey": "sb_secret_fixture_only"}
        assert json["p_architect_id"] == PROJECT
        assert json["p_project_id"] == PROJECT
        assert json["p_inputs"]["area_m2"] == "80"
        return httpx.Response(200, json=True)

    monkeypatch.setenv("SUPABASE_URL", "https://local.test")
    monkeypatch.setenv("SUPABASE_SERVER_KEY", "sb_secret_fixture_only")
    monkeypatch.setattr(httpx, "post", write)
    assert main.save_version(main.UUID(PROJECT), PROJECT, CRITERIA, {"budget_ht": "96000.00"}, None)
