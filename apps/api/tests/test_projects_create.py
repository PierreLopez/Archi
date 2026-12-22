import httpx
import pytest
from fastapi.testclient import TestClient

from app import main

client = TestClient(main.app)
PROJECT = {
    "id": "11111111-1111-1111-1111-111111111111",
    "name": "Atelier test",
    "address": "Rue fictive",
    "area_m2": "30.25",
    "property_type": "Maison",
}
AUTH = {"Authorization": "Bearer owner"}


@pytest.mark.parametrize("changes", [
    {"name": " "}, {"address": ""}, {"area_m2": ""}, {"area_m2": 0},
    {"area_m2": -1}, {"property_type": ""}, {"owner_id": PROJECT["id"]},
])
def test_creation_refuses_invalid_input_without_insert(monkeypatch, changes):
    def upstream(method, path, token, **kwargs):
        assert path == "/auth/v1/user"
        return httpx.Response(200, json={"id": "owner"})

    monkeypatch.setattr(main, "supabase_request", upstream)
    assert client.post("/api/projects", headers=AUTH, json=PROJECT | changes).status_code == 422


def test_creation_requires_session():
    assert client.post("/api/projects", json=PROJECT).status_code == 401


@pytest.mark.parametrize("already_exists", [False, True])
def test_creation_is_idempotent_and_forwards_user(monkeypatch, already_exists):
    def upstream(method, path, token, **kwargs):
        assert token == "owner"
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        assert path == "/rest/v1/projects"
        if method == "POST":
            assert kwargs["prefer"] == "resolution=ignore-duplicates,return=representation"
            assert kwargs["params"]["on_conflict"] == "id"
            assert kwargs["json"] == PROJECT
            return httpx.Response(201, json=[] if already_exists else [PROJECT])
        assert already_exists and kwargs["params"]["id"] == f"eq.{PROJECT['id']}"
        return httpx.Response(200, json=[PROJECT])

    monkeypatch.setattr(main, "supabase_request", upstream)
    result = client.post("/api/projects", headers=AUTH, json=PROJECT)
    assert result.status_code == (200 if already_exists else 201)
    assert result.json() == PROJECT


def test_creation_conflict_does_not_leak_project(monkeypatch):
    def upstream(method, path, token, **kwargs):
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        return httpx.Response(200, json=[])

    monkeypatch.setattr(main, "supabase_request", upstream)
    result = client.post("/api/projects", headers=AUTH, json=PROJECT)
    assert result.status_code == 409
    assert "Atelier" not in result.text
