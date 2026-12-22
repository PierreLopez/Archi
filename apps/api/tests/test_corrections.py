from decimal import Decimal as D
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from app.corrections import Correction, LotRule, apply_correction, distribute

ID = "11111111-1111-1111-1111-111111111111"
URL = f"/api/projects/{ID}"
HEADERS = {"Authorization": "Bearer architect", "X-Archi-Versions": "true"}
WORK = "full_renovation"
RULES = [
    {"key": "electricity", "name": "Électricité", "weights": {WORK: "0.4"}},
    {"key": "plumbing", "name": "Plomberie", "weights": {WORK: "0.6"}},
]


def correction(version, target, amount, **values):
    return {"request_id": str(uuid4()), "base_version_id": version, "target": target,
            "amount_ht": amount, **values}


def test_distribution_absorbs_rounding_without_negative_lots():
    assert distribute(D("0.01"), [D(1)] * 3) == [D("0.01"), D("0.00"), D("0.00")]
    values = distribute(D("0.04"), [D(1)] * 7)
    assert sum(values) == D("0.04") and min(values) >= 0
    assert distribute(D("1.00"), [D(1)] * 3) == [D("0.34"), D("0.33"), D("0.33")]


def test_empty_lots_keep_global_budget_and_zero_total_uses_fallback():
    prior = {"budget_ht": "0.00", "price_per_m2_ht": "0.00", "vat_rate": "0.20"}
    edit = Correction.model_validate(correction(1, "budget", "10"))
    rules = [LotRule.model_validate(rule) for rule in RULES]
    assert apply_correction(prior, edit, D("3"), WORK, rules)["lots"] == []
    prior["lots"] = [{"key": rule.key, "name": rule.name, "amount_ht": "0.00"} for rule in rules]
    result = apply_correction(prior, edit, D("3"), WORK, rules)
    assert [lot["amount_ht"] for lot in result["lots"]] == ["4.00", "6.00"]
    assert result["price_per_m2_ht"] == "3.33" and result["budget_ttc"] == "12.00"
    assert result["correction"]["allocation"] == "fallback"
    assert result["allocation_weights"][0]["weights"][WORK] == "0.4"


@pytest.fixture
def scenario(monkeypatch):
    draft = {"status": "draft", "work_type": WORK, "finish_level": "standard", "initial_condition": "fair"}
    project = {"id": ID, "address": "Rue fictive", "area_m2": "80", "estimate": draft}
    rules = {
        "prices": [draft | {"price": "1200"}], "lot_fallback": RULES,
        "fees": [{"min_area_m2": "0", "design": "0.08", "consultation": "0.1", "full": "0.13"}],
        "vat_rate": "0.20", "grid_weight": "0.70", "minimum_score": "0.60", "reference_limit": 5,
        "weights": {"work_type": "0.30", "finish_level": "0.25", "area": "0.20",
                    "initial_condition": "0.15", "location": "0.10"},
    }
    versions = []

    def upstream(method, path, token, **kwargs):
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": ID})
        if path == "/rest/v1/projects":
            return httpx.Response(200, json=[project] if token == "architect" else [])
        assert token == "architect"
        if path == "/rest/v1/default_rules":
            return httpx.Response(200, json=[{"rules": rules}])
        if path in ("/rest/v1/architect_rules", "/rest/v1/cost_references"):
            return httpx.Response(200, json=[])
        assert path == "/rest/v1/estimate_versions"
        params = kwargs["params"]
        rows = list(reversed(versions)) if params["order"] == "id.desc" else versions[:]
        if "id" in params:
            rows = [row for row in rows if row["id"] < int(params["id"].split(".")[1])]
        if "result->correction" in params:
            rows = [row for row in rows if "correction" in row["result"]]
        if "result->correction->>request_id" in params:
            request_id = params["result->correction->>request_id"].removeprefix("eq.")
            rows = [row for row in rows if row["result"].get("correction", {}).get("request_id") == request_id]
        return httpx.Response(200, json=rows[:params["limit"]])

    def persist(project_id, actor, inputs, snapshot, base_version_id):
        assert str(project_id) == ID and actor == ID
        assert base_version_id == (versions[-1]["id"] if versions else None)
        versions.append({"id": len(versions) + 1, "inputs": inputs.model_dump(mode="json"),
                         "result": snapshot, "created_at": "2026-12-22T19:00:00Z"})
        return True

    monkeypatch.setattr(main, "supabase_request", upstream)
    monkeypatch.setattr(main, "save_version", persist)
    api = TestClient(main.app)
    return api, lambda data: api.post(f"{URL}/initial-estimate", headers=HEADERS, json=data), versions


def test_separate_targets_history_immutable_initial_and_retry(scenario):
    api, post, versions = scenario
    first = post({}).json()
    assert first["initial"]["budget_ht"] == "96000.00"
    initial_id = first["version"]["id"]
    payload = {"correction": correction(initial_id, "budget", "100000.01", comment=" Devis confirmé ")}
    budget = post(payload).json()
    assert budget["budget_ht"] == "100000.01" and budget["price_per_m2_ht"] == "1250.00"
    assert budget["difference_ht"] == "4000.01"
    assert not budget["lots"]
    assert post(payload).json()["version"] == budget["version"]
    assert len(versions) == 2

    unit = post({"correction": correction(budget["version"]["id"], "unit_price", "1250.17")}).json()
    assert unit["budget_ht"] == "100013.60" and unit["price_per_m2_ht"] == "1250.17"
    lot = post({"correction": correction(unit["version"]["id"], "lot", "42000", lot_key="electricity")}).json()
    assert lot["budget_ht"] == "102008.16"
    assert lot["price_per_m2_ht"] == "1275.10"
    assert lot["initial"] == first["initial"]
    assert versions[0]["result"]["budget_ht"] == "96000.00"
    assert "correction" not in versions[0]["result"]

    redistributed = post({"correction": correction(lot["version"]["id"], "budget", "200000.01")}).json()
    assert sum(D(item["amount_ht"]) for item in redistributed["lots"]) == D("200000.01")
    assert redistributed["correction"]["allocation"] == "proportional"
    history = api.get(f"{URL}/estimate-versions", headers=HEADERS).json()["versions"]
    assert [row["target"] for row in history] == ["budget", "lot", "unit_price", "budget"]
    assert [row["comment"] for row in history] == ["", "", "", "Devis confirmé"]
    assert all(row["created_at"] for row in history)
    assert post(payload).status_code == 409
    assert api.get(f"{URL}/estimate-versions", headers={"Authorization": "Bearer other"}).status_code == 404
    assert api.get(f"{URL}/estimate-versions").status_code == 401


@pytest.mark.parametrize("choice,amount", [("keep", "8000.00"), ("automatic", "13000.00")])
def test_correcting_with_a_manual_fee_requires_explicit_confirmation(scenario, choice, amount):
    _, post, _ = scenario
    before = post({"fee_settings": {"mode": "manual", "mission": "full", "amount_ht": "8000"}}).json()
    corrected = post({"correction": correction(before["version"]["id"], "budget", "100000")}).json()
    assert corrected["fees"]["decision_required"] is True
    after = post({"fee_decision": {"choice": choice, "budget_ht": "100000"}}).json()
    assert after["fees"]["amount_ht"] == amount
    assert "correction" not in after
    assert after["adjusted"] and after["budget_ht"] == corrected["budget_ht"]


def test_confirmation_returns_the_committed_correction_even_if_a_newer_version_arrives(scenario, monkeypatch):
    _, post, versions = scenario
    first = post({}).json()
    persist = main.save_version

    def intervening_write(project_id, actor, inputs, snapshot, base):
        assert persist(project_id, actor, inputs, snapshot, base)
        newer = snapshot | {"budget_ht": "120000.00", "price_per_m2_ht": "1500.00"}
        newer.pop("correction")
        return persist(project_id, actor, inputs, newer, versions[-1]["id"])

    monkeypatch.setattr(main, "save_version", intervening_write)
    receipt = post({"correction": correction(first["version"]["id"], "budget", "100000.00")}).json()
    assert receipt["version"]["id"] == "2" and receipt["budget_ht"] == "100000.00"
    assert post({}).json()["budget_ht"] == "120000.00"
