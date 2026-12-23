import httpx
import pytest
from fastapi.testclient import TestClient

from app import main

PROJECT = "11111111-1111-1111-1111-111111111111"
STATUS = f"/api/projects/{PROJECT}/status"
DETAIL = f"/api/projects/{PROJECT}"
api = TestClient(main.app)


@pytest.mark.parametrize("status", ["draft", "in_progress", "sent", "accepted", "refused", "archived"])
def test_update_status_only_updates_the_status(monkeypatch, status):
    saved = {"status": status, "updated_at": "2026-12-24T11:00:00+00:00"}

    def upstream(method, path, token, **kwargs):
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        assert (method, path, token) == ("PATCH", "/rest/v1/projects", "owner")
        assert kwargs["params"] == {"select": "status,updated_at", "id": f"eq.{PROJECT}"}
        assert kwargs["json"] == {"status": status}
        assert kwargs["prefer"] == "return=representation"
        return httpx.Response(200, json=[saved])

    monkeypatch.setattr(main, "supabase_request", upstream)
    response = api.patch(STATUS, headers={"Authorization": "Bearer owner"}, json={"status": status})
    assert response.status_code == 200
    assert response.json() == saved
    assert response.headers["Cache-Control"] == "private, no-store"


@pytest.mark.parametrize("payload", [{}, {"status": "approved"}, {"status": "draft", "owner_id": PROJECT}])
def test_invalid_status_is_rejected(monkeypatch, payload):
    def authenticate(method, path, token):
        assert path == "/auth/v1/user"
        return httpx.Response(200, json={"id": token})

    monkeypatch.setattr(main, "supabase_request", authenticate)
    assert api.patch(STATUS, headers={"Authorization": "Bearer owner"}, json=payload).status_code == 422


@pytest.mark.parametrize("method, url, body", [("PATCH", STATUS, {"status": "sent"}), ("DELETE", DETAIL, None)])
def test_project_mutations_follow_identity_and_origin(monkeypatch, method, url, body):
    def upstream(verb, path, token, **kwargs):
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        assert (verb, path) == (method, "/rest/v1/projects")
        assert kwargs["params"]["id"] == f"eq.{PROJECT}"
        if method == "DELETE":
            assert kwargs["params"]["select"] == "id"
            assert kwargs["prefer"] == "return=representation"
        if token == "unavailable":
            return httpx.Response(503)
        return httpx.Response(200, json=[{"id": PROJECT}] if token == "owner" else [])

    monkeypatch.setattr(main, "supabase_request", upstream)
    assert api.request(method, url, json=body).status_code == 401
    assert api.request(method, url, json=body, headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert api.request(method, url, json=body, headers={"Authorization": "Bearer other"}).status_code == 404
    assert api.request(method, url, json=body, headers={"Authorization": "Bearer unavailable"}).status_code == 503
    response = api.request(method, url, json=body, headers={"Authorization": "Bearer owner"})
    assert response.status_code == (204 if method == "DELETE" else 200)
    if method == "DELETE":
        assert response.content == b""
