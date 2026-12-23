import httpx
import pytest
from fastapi.testclient import TestClient

from app import main

client = TestClient(main.app)
calculation = {"area_m2": "80", "price_per_m2_ht": "1860", "vat_rate": "0.2"}


def test_health():
    assert client.get("/api/health").json() == {"status": "ok"}


def test_calculate_estimate():
    response = client.post("/api/estimates/calculate", json=calculation)
    assert response.status_code == 200
    assert response.json() == {"budget_ht": "148800.00", "vat": "29760.00", "budget_ttc": "178560.00"}


def test_rounds_money_to_cents():
    response = client.post(
        "/api/estimates/calculate",
        json={"area_m2": "1.25", "price_per_m2_ht": "1.02", "vat_rate": "0.5"},
    )
    assert response.json() == {"budget_ht": "1.28", "vat": "0.64", "budget_ttc": "1.92"}


@pytest.mark.parametrize("invalid", [
    {"area_m2": 0}, {"area_m2": -1}, {"area_m2": "NaN"},
    {"price_per_m2_ht": -1}, {"vat_rate": "1.1"},
])
def test_rejects_invalid_values(invalid):
    response = client.post("/api/estimates/calculate", json=calculation | invalid)
    assert response.status_code == 422


def test_rejects_missing_token():
    assert client.get("/api/projects").status_code == 401


def test_rejects_invalid_token_without_accessing_database(monkeypatch):
    def invalid(method, path, token):
        assert (method, path, token) == ("GET", "/auth/v1/user", "invalid")
        return httpx.Response(401)
    monkeypatch.setattr(main, "supabase_request", invalid)
    assert client.get("/api/projects", headers={"Authorization": "Bearer invalid"}).status_code == 401


def test_projects_forward_identity_to_rls(monkeypatch):
    def upstream(method, path, *, headers, **kwargs):
        assert headers == {"Authorization": "Bearer fake-token", "apikey": "fake-key"}
        if path.endswith("/auth/v1/user"):
            return httpx.Response(200, json={"id": "test-user"})
        assert path.endswith("/rest/v1/rpc/list_projects")
        return httpx.Response(200, json=[{"name": "Projet fictif"}])
    monkeypatch.setenv("SUPABASE_URL", "https://example.test")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "fake-key")
    monkeypatch.setattr(main.httpx, "request", upstream)
    response = client.get("/api/projects", headers={"Authorization": "Bearer fake-token"})
    assert response.json() == [{"name": "Projet fictif"}]
    assert response.headers["Cache-Control"] == "private, no-store"


def test_invalid_credentials(monkeypatch):
    monkeypatch.setattr(main, "supabase_request", lambda *args, **kwargs: httpx.Response(400))
    response = client.post("/api/auth/sign-in", json={"email": "test@example.test", "password": "fake"})
    assert response.status_code == 401


def test_invalid_password_is_not_reflected():
    password = "fake-password-" * 30
    response = client.post("/api/auth/sign-in", json={"email": "test@example.test", "password": password})
    assert response.status_code == 422
    assert password not in response.text
    assert "input" not in response.json()["detail"][0]
