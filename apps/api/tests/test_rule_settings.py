from copy import deepcopy
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from app import main

PROJECT = "11111111-1111-1111-1111-111111111111"
OTHER = "22222222-2222-2222-2222-222222222222"
PROJECT_API = f"/api/projects/{PROJECT}"
HEADERS = {"Authorization": "Bearer architect", "X-Archi-Versions": "true"}
SECOND = {"Authorization": "Bearer other"}
DRAFT = {"status": "draft", "work_type": "full_renovation", "finish_level": "standard", "initial_condition": "fair"}
DEFAULT = {
    "prices": [{key: value for key, value in DRAFT.items() if key != "status"} | {"price": "1200"}],
    "fees": [{"min_area_m2": "0", "design": "0.08", "consultation": "0.1", "full": "0.13"}],
    "lot_fallback": [{"key": "electricity", "name": "Électricité",
                      "weights": dict.fromkeys(["refresh", "partial_renovation", "full_renovation", "heavy_restructuring"], "1")}],
    "vat_rate": "0.20", "grid_weight": "0.70", "minimum_score": "0.60", "reference_limit": 5,
    "weights": {"work_type": "0.30", "finish_level": "0.25", "area": "0.20",
                "initial_condition": "0.15", "location": "0.10"},
}
DATE = "2026-12-23T09:00:00Z"


@pytest.fixture
def settings_store(monkeypatch):
    defaults = deepcopy(DEFAULT)
    records = {}
    snapshots = []
    project = {"id": PROJECT, "address": "Rue fictive", "area_m2": "80", "estimate": deepcopy(DRAFT)}

    def upstream(method, path, token, **kwargs):
        account = {"architect": PROJECT, "other": OTHER}[token]
        params = kwargs.get("params", {})
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": account})
        if path == "/rest/v1/projects":
            if account != PROJECT or params.get("id", f"eq.{PROJECT}") != f"eq.{PROJECT}":
                return httpx.Response(200, json=[])
            if method == "PATCH":
                approved = project.get("approved_estimate_version_id")
                expected = "is.null" if approved is None else f"eq.{approved}"
                if params["approved_estimate_version_id"] != expected:
                    return httpx.Response(200, json=[])
                project.update(kwargs["json"])
            return httpx.Response(200, json=[project])
        if path in ("/rest/v1/default_rules", "/rest/v1/default_rule_versions"):
            return httpx.Response(200, json=[{"rules": defaults, "revision": 1}])
        if path == "/rest/v1/architect_rules":
            history = records.setdefault(account, [])
            assert method == "GET"
            return httpx.Response(200, json=history[-1:])
        if path == "/rest/v1/architect_rule_versions":
            return httpx.Response(200, json=list(reversed(records.get(account, []))))
        if path == "/rest/v1/cost_references":
            return httpx.Response(200, json=[])
        assert path == "/rest/v1/estimate_versions"
        rows = snapshots if account == PROJECT else []
        if filter_id := params.get("id"):
            rows = [row for row in rows if int(filter_id.removeprefix("eq.")) == row["id"]]
        if by_request := params.get("result->correction->>request_id"):
            rows = [row for row in rows if f'eq.{row["result"].get("correction", {}).get("request_id")}' == by_request]
        if "result->correction" in params:
            rows = [row for row in rows if "correction" in row["result"]]
        if params.get("order") == "id.desc":
            rows = rows[::-1]
        if method == "PATCH":
            for row in rows:
                row.update(kwargs["json"])
            return httpx.Response(200, json=rows)
        return httpx.Response(200, json=rows[:params["limit"]])

    def persist(project_id, actor, inputs, snapshot, base):
        assert str(project_id) == PROJECT == actor
        assert base == (snapshots[-1]["id"] if snapshots else None)
        snapshots.append({"id": len(snapshots) + 1, "inputs": inputs.model_dump(mode="json"),
                          "result": snapshot, "created_at": DATE})
        return True

    def rpc(action, body, _error):
        assert action == "save_architect_rules"
        history = records.setdefault(body["p_owner_id"], [])
        current = history[-1] if history else None
        values = body["p_rules"]
        if current and current["rules"] == values:
            return current
        if body["p_base_revision"] != (current["revision"] if current else 0):
            return None
        history.append({"revision": len(history) + 1, "changed_at": DATE, "rules": values})
        return history[-1]

    monkeypatch.setattr(main, "estimate_server_rpc", rpc)
    monkeypatch.setattr(main, "supabase_request", upstream)
    monkeypatch.setattr(main, "save_version", persist)
    return TestClient(main.app), defaults, snapshots, project


def save(client, revision, rules, headers=HEADERS):
    return client.put("/api/settings/rules", headers=headers, json={"base_revision": revision, "rules": rules})


def calculate(client, data=None):
    return client.post(f"{PROJECT_API}/initial-estimate", json=data or {}, headers=HEADERS)


def test_settings_edit_all_categories_versions_and_isolation(settings_store):
    client, default, _, _ = settings_store
    settings = deepcopy(default)
    settings["prices"][0]["price"] = "1480"
    settings["fees"][0]["full"] = "0.15"
    settings["vat_rate"] = "0.10"
    settings["grid_weight"] = ".80"
    settings["weights"]["area"] = "0.25"
    settings["weights"]["location"] = "0.05"
    settings["minimum_score"] = "0.55"
    settings["reference_limit"] = 3
    settings["lot_fallback"].append({"key": "paint", "name": "Peinture", "weights": {
        key: "0.20" for key in settings["lot_fallback"][0]["weights"]
    }})
    settings["lot_fallback"][0]["weights"] = dict.fromkeys(settings["lot_fallback"][0]["weights"], "0.80")
    first = save(client, 0, settings)
    assert first.status_code == 200 and first.json()["revision"] == 1
    assert save(client, 0, settings).json()["revision"] == 1
    assert client.get("/api/settings/rules", headers=SECOND).json()["rules"] == default
    assert client.get("/api/settings/rules/history", headers=SECOND).json()["versions"] == []
    updated = settings | {"vat_rate": "0.12"}
    assert save(client, 1, updated).json()["revision"] == 2
    assert save(client, 1, settings).status_code == 409
    history = client.get("/api/settings/rules/history", headers=HEADERS).json()["versions"]
    assert [row["revision"] for row in history] == [2, 1]
    assert [row["rules"]["vat_rate"] for row in history] == ["0.12", "0.10"]
    assert all(row["changed_at"] for row in history)
    assert client.get("/api/settings/rules").status_code == 401


@pytest.mark.parametrize("mutate", [
    lambda rules: rules["prices"].append(rules["prices"][0]),
    lambda rules: rules["weights"].update(area="0.5"),
    lambda rules: rules["lot_fallback"][0]["weights"].update(refresh="0.4"),
    lambda rules: rules["fees"][0].update(min_area_m2=10),
    lambda rules: rules.update(reference_limit=6),
])
def test_invalid_rules_are_rejected(settings_store, mutate):
    client, default, _, _ = settings_store
    values = deepcopy(default)
    mutate(values)
    assert save(client, 0, values).status_code == 422


def test_recalculation_uses_new_rules_without_altering_existing_version(settings_store):
    client, default, snapshots, _ = settings_store
    first = calculate(client).json()
    new = deepcopy(default)
    new["prices"][0]["price"] = "1400"
    new["fees"][0]["full"] = "0.19"
    new["vat_rate"] = "0.10"
    assert save(client, 0, new).status_code == 200
    assert calculate(client).json()["version"] == first["version"]
    pinned = calculate(client, {"fee_settings": {"mission": "full", "mode": "grid"}}).json()
    assert pinned["fees"]["amount_ht"] == "12480.00"
    change = {"recalculate": {"request_id": str(uuid4()), "base_version_id": pinned["version"]["id"]}}
    next_version = calculate(client, change).json()
    assert next_version["budget_ht"] == "112000.00"
    assert next_version["fees"]["amount_ht"] == "21280.00"
    assert next_version["vat_rate"] == "0.10"
    assert next_version["rule_version"] == {"source": "personal", "revision": 1}
    assert snapshots[0]["result"]["budget_ht"] == "96000.00"
    assert next_version["initial"] == first["initial"]
    assert calculate(client, change).json()["version"] == next_version["version"]
    history = client.get(f"{PROJECT_API}/estimate-versions", headers=HEADERS).json()["versions"]
    assert history[0]["target"] == "rules" and len(snapshots) == 3


def test_manual_tariff_is_local_until_promoted_to_personal_rules(settings_store):
    client, default, _, _ = settings_store
    default["prices"].clear()
    assert calculate(client).json()["detail"]["code"] == "tariff_missing"
    result = calculate(client, {"manual_price": "1250"}).json()
    assert result["budget_ht"] == "100000.00"
    assert client.get("/api/settings/rules", headers=HEADERS).json()["rules"]["prices"] == []
    request = {"version_id": result["version"]["id"], "price": "1250.00"}
    assert client.post(f"{PROJECT_API}/tariff-rule", headers=SECOND, json=request).status_code == 404
    assert client.post(f"{PROJECT_API}/tariff-rule", headers=HEADERS, json=request | {"price": "1251"}).status_code == 409
    assert client.post(f"{PROJECT_API}/tariff-rule", headers=HEADERS, json=request).status_code == 200
    assert client.post(f"{PROJECT_API}/tariff-rule", headers=HEADERS, json=request).status_code == 200
    updated = client.get("/api/settings/rules", headers=HEADERS).json()
    assert len(updated["rules"]["prices"]) == 1 and updated["revision"] == 1
    assert updated["rules"]["prices"][0]["price"] == "1250.00"
    assert client.get("/api/settings/rules", headers=SECOND).json()["rules"]["prices"] == []


def test_changing_project_surface_reuses_pinned_rules_until_explicit_recalculation(settings_store):
    client, default, _, project = settings_store
    original = calculate(client, {"fee_settings": {"mission": "full", "mode": "grid"}}).json()
    new = deepcopy(default)
    new["prices"][0]["price"] = "1500"
    new["fees"][0]["full"] = "0.20"
    assert save(client, 0, new).status_code == 200
    project["area_m2"] = "100"
    resized = calculate(client).json()
    assert resized["budget_ht"] == "120000.00" and resized["fees"]["amount_ht"] == "15600.00"
    assert resized["rule_version"] == original["rule_version"]
    refreshed = calculate(client, {"recalculate": {
        "request_id": str(uuid4()), "base_version_id": resized["version"]["id"],
    }}).json()
    assert refreshed["budget_ht"] == "150000.00" and refreshed["fees"]["amount_ht"] == "30000.00"
