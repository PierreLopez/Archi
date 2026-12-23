import httpx
import pytest
from fastapi.testclient import TestClient

from app import main

PROJECT = "11111111-1111-1111-1111-111111111111"
DETAILS = {"name": "Atelier test", "address": "Rue fictive", "area_m2": "20.25", "property_type": "Maison"}


@pytest.fixture
def api():
    return TestClient(main.app, base_url="https://archi.local")


def test_sign_in_cookie_reload_and_sign_out(api, monkeypatch):
    seen = []

    def supabase(method, path, token=None, **kwargs):
        seen.append((method, path, token))
        if path.endswith("grant_type=password"):
            return httpx.Response(200, json={"access_token": "private-token", "expires_in": 600})
        if path == "/rest/v1/rpc/list_projects":
            return httpx.Response(200, json=[])
        return httpx.Response(200, json={"id": "test-user"})

    monkeypatch.setattr(main, "supabase_request", supabase)
    response = api.post("/api/auth/sign-in", json={"email": "a@example.test", "password": "test"})
    assert response.status_code == 204
    assert response.content == b""
    assert {"httponly", "samesite=strict", "secure", "path=/api", "max-age=600"} <= {
        part.strip().lower() for part in response.headers["Set-Cookie"].split(";")
    }
    assert api.get("/api/projects").json() == []
    assert ("GET", "/rest/v1/rpc/list_projects", "private-token") in seen
    assert api.post("/api/auth/sign-out").status_code == 204
    assert ("POST", "/auth/v1/logout?scope=local", "private-token") in seen
    assert api.get("/api/projects").status_code == 401


def test_cross_origin_mutation_is_refused(api):
    assert api.post("/api/auth/sign-out", headers={"Sec-Fetch-Site": "same-site"}).status_code == 403
    assert api.put(f"/api/projects/{PROJECT}", json=DETAILS,
                   headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403


def test_no_signup_route(api):
    assert api.post("/api/auth/sign-up", json={"email": "a@example.test", "password": "test"}).status_code == 404


def test_invitation_exchange_and_password_setup(api, monkeypatch):
    def supabase(method, path, token=None, **kwargs):
        if path == "/auth/v1/verify":
            assert kwargs["json"] == {"type": "invite", "token_hash": "valid-fake-invite-hash"}
            return httpx.Response(200, json={"access_token": "temporary"})
        assert (method, path, token) == ("PUT", "/auth/v1/user", "temporary")
        return httpx.Response(200)

    monkeypatch.setattr(main, "supabase_request", supabase)
    assert api.post("/api/auth/activate", json={"password": "a-test-password"}).status_code == 401
    result = api.post("/api/auth/activate", json={"password": "a-test-password", "token_hash": "valid-fake-invite-hash"})
    assert result.status_code == 204
    assert result.content == b""
    assert api.get("/api/projects").status_code == 401


def test_expired_invitation(api, monkeypatch):
    monkeypatch.setattr(main, "supabase_request", lambda *args, **kwargs: httpx.Response(403))
    assert api.post("/api/auth/activate", json={"password": "a-test-password", "token_hash": "expired-fake-invite"}).status_code == 401


def test_password_retry_stays_out_of_application_session(api, monkeypatch):
    def supabase(method, path, token=None, **kwargs):
        if path == "/auth/v1/verify":
            return httpx.Response(200, json={"access_token": "temporary"})
        assert (method, path, token) == ("PUT", "/auth/v1/user", "temporary")
        return httpx.Response(422 if kwargs["json"]["password"] == "first-password" else 200)

    monkeypatch.setattr(main, "supabase_request", supabase)
    first = api.post("/api/auth/activate", json={"password": "first-password", "token_hash": "valid-fake-invite"})
    assert first.status_code == 422
    assert "httponly" in first.headers["Set-Cookie"].lower()
    assert "Path=/api/auth/activate" in first.headers["Set-Cookie"]
    assert api.get("/api/projects").status_code == 401
    assert api.post("/api/auth/activate", json={"password": "other-password"}).status_code == 204
    assert main.INVITE not in api.cookies


@pytest.mark.parametrize("method, expected", [("GET", "GET"), ("PUT", "PATCH")])
def test_project_routing_and_rls_identity(api, monkeypatch, method, expected):
    def supabase(verb, path, token=None, **kwargs):
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        assert (verb, path, kwargs["params"]["id"]) == (expected, "/rest/v1/projects", f"eq.{PROJECT}")
        if expected == "PATCH":
            assert kwargs["prefer"] == "return=representation"
            assert kwargs["json"] == DETAILS
        return httpx.Response(200, json=[{"id": PROJECT, **DETAILS}] if token == "owner" else [])

    monkeypatch.setattr(main, "supabase_request", supabase)
    options = {"json": DETAILS} if method == "PUT" else {}
    url = f"/api/projects/{PROJECT}"
    assert api.request(method, url, headers={"Authorization": "Bearer other"}, **options).status_code == 404
    assert api.request(method, url, headers={"Authorization": "Bearer owner"}, **options).json()["id"] == PROJECT


def test_project_update_rejects_owner_injection(api, monkeypatch):
    monkeypatch.setattr(main, "supabase_request", lambda *args, **kwargs: httpx.Response(200, json={"id": "owner"}))
    assert api.put(f"/api/projects/{PROJECT}", headers={"Authorization": "Bearer owner"},
                   json=DETAILS | {"owner_id": PROJECT}).status_code == 422


@pytest.mark.parametrize("override", [True, False])
def test_rules_fallback(api, monkeypatch, override):
    def supabase(method, path, token=None, **kwargs):
        assert token == "fictitious"
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": token})
        if path == "/rest/v1/architect_rules":
            return httpx.Response(200, json=[{"rules": {"custom": True}}] if override else [])
        assert not override and path == "/rest/v1/default_rules"
        return httpx.Response(200, json=[{"rules": {"custom": False}}])

    monkeypatch.setattr(main, "supabase_request", supabase)
    assert api.get("/api/rules", headers={"Authorization": "Bearer fictitious"}).json() == {
        "source": "personal" if override else "default", "rules": {"custom": override},
    }
