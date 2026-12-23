import httpx
import pytest
from fastapi.testclient import TestClient

from app import main
from test_rule_settings import HEADERS, PROJECT_API, SECOND, calculate, settings_store

OVERVIEW = f"{PROJECT_API}/overview"


def test_overview_reads_the_latest_recorded_amounts_without_recalculating(settings_store):
    api, _, snapshots, project = settings_store
    project["status"] = "sent"
    initial = api.get(OVERVIEW, headers=HEADERS)
    assert initial.status_code == 200 and initial.json()["current_estimate"] is None
    assert initial.json()["status"] == "sent"
    assert len(snapshots) == 0

    calculated = calculate(api, {"fee_settings": {"mode": "rate", "rate": "0", "mission": "full"}})
    assert calculated.status_code == 200
    result = calculated.json()
    project["area_m2"] = "100"
    overview = api.get(OVERVIEW, headers=HEADERS)
    assert overview.headers["Cache-Control"] == "private, no-store"
    assert overview.json()["area_m2"] == "100"
    assert overview.json()["current_estimate"] == {
        "budget_ht": result["budget_ht"],
        "price_per_m2_ht": result["price_per_m2_ht"],
        "area_m2": "80",
        "fees_ht": "0.00",
        "fee_pending": False,
    }
    assert len(snapshots) == 1
    assert api.get(OVERVIEW, headers=SECOND).status_code == 404
    assert api.get(OVERVIEW).status_code == 401


def test_overview_reports_a_pending_fee_after_a_budget_change(settings_store):
    api, _, _, _ = settings_store
    first = calculate(api, {"fee_settings": {"mode": "manual", "amount_ht": "3600", "mission": "full"}})
    second = calculate(api, {"manual_price": "1400"})
    assert first.status_code == second.status_code == 200
    assert api.get(OVERVIEW, headers=HEADERS).json()["current_estimate"] == {
        "budget_ht": "112000.00", "price_per_m2_ht": "1400.00", "area_m2": "80", "fees_ht": None, "fee_pending": True,
    }


@pytest.mark.parametrize("unavailable", ["projects", "estimate_versions"])
def test_overview_data_failure_does_not_render_a_draft(monkeypatch, unavailable):
    def upstream(method, path, token, **kwargs):
        assert method == "GET"
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        if path == f"/rest/v1/{unavailable}":
            return httpx.Response(503)
        assert path == "/rest/v1/projects"
        return httpx.Response(200, json=[{"name": "Projet fictif"}])

    monkeypatch.setattr(main, "supabase_request", upstream)
    response = TestClient(main.app).get(OVERVIEW, headers=HEADERS)
    assert response.status_code == 503
    assert "Projet fictif" not in response.text
