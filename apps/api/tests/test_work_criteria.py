import httpx
import pytest
from fastapi.testclient import TestClient

from app import main

client = TestClient(main.app)
ID = "11111111-1111-1111-1111-111111111111"
URL = f"/api/projects/{ID}/work-criteria"
AUTH = {"Authorization": "Bearer architect"}


@pytest.mark.parametrize("data", [
    {}, {"work_type": "Unknown"}, {"finish_level": ["economy", "premium"]},
    {"initial_condition": None}, {"status": "draft"}, {"project_id": ID},
])
def test_bad_changes_never_reach_database(monkeypatch, data):
    def upstream(method, path, token, **kwargs):
        assert path == "/auth/v1/user"
        return httpx.Response(200, json={"id": token})
    monkeypatch.setattr(main, "supabase_request", upstream)
    assert client.patch(URL, headers=AUTH, json=data).status_code == 422


@pytest.mark.parametrize("returns_row", [True, False])
def test_criteria_patch_forwards_only_changes_and_user_token(monkeypatch, returns_row):
    saved = {"work_type": "refresh", "finish_level": "standard", "initial_condition": "good"}

    def upstream(method, path, token, **kwargs):
        assert token == "architect"
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        assert (method, path) == ("PATCH", "/rest/v1/estimates")
        assert kwargs["prefer"] == "return=representation"
        assert kwargs["params"]["project_id"] == f"eq.{ID}"
        assert kwargs["params"]["status"] == "eq.draft"
        assert kwargs["json"] == {"work_type": "refresh"}
        return httpx.Response(200, json=[saved] if returns_row else [])

    monkeypatch.setattr(main, "supabase_request", upstream)
    response = client.patch(URL, headers=AUTH, json={"work_type": "refresh"})
    assert response.status_code == (200 if returns_row else 404)
    if returns_row:
        assert response.json() == saved
        assert response.headers["Cache-Control"] == "private, no-store"


def test_rejects_anonymous_and_cross_origin():
    assert client.patch(URL, json={"work_type": "refresh"}).status_code == 401
    assert client.patch(URL, headers=AUTH | {"Sec-Fetch-Site": "cross-site"},
                        json={"work_type": "refresh"}).status_code == 403
