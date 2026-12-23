from uuid import uuid4

from test_rule_settings import HEADERS, PROJECT_API, SECOND, calculate, settings_store

VERSIONS = f"{PROJECT_API}/versions"


def version_edit(current, **fields):
    return {"base_version_id": current["version"]["id"], "request_id": str(uuid4()), **fields}


def test_all_versions_include_initial_and_fee_only_changes(settings_store):
    api, _, _, _ = settings_store
    initial = calculate(api).json()
    single = api.get(VERSIONS, headers=HEADERS).json()
    assert single["initial"] == single["current"] == initial["version"]["id"]
    assert len(single["versions"]) == 1
    newer = calculate(api, {"fee_settings": {"mode": "grid", "mission": "full"}}).json()
    data = api.get(VERSIONS, headers=HEADERS).json()
    assert data["current"] == newer["version"]["id"]
    assert [row["id"] for row in data["versions"]] == [newer["version"]["id"], initial["version"]["id"]]
    detail = api.get(f'{VERSIONS}/{newer["version"]["id"]}', headers=HEADERS).json()
    assert detail["fees_ht"] == "12480.00" and detail["lots"] == [] and detail["created_at"]
    assert api.get(VERSIONS, headers=SECOND).status_code == 404
    assert api.get(f'{VERSIONS}/{initial["version"]["id"]}', headers=SECOND).status_code == 404
    assert api.get(VERSIONS).status_code == 401


def test_restore_copies_snapshot_and_keeps_project_surface_and_old_versions(settings_store):
    api, _, snapshots, project = settings_store
    first = calculate(api, {"fee_settings": {"mode": "grid", "mission": "full"}}).json()
    older = calculate(api, {"lot_sheet": version_edit(first, lots=[
        {"key": "plumbing", "name": "Plomberie", "amount_ht": "12000"},
        {"key": "electricity", "name": "Électricité", "amount_ht": "8000"},
    ], comment="Devis de visite")}).json()
    original_result = snapshots[-1]["result"].copy()
    project["area_m2"] = "100"
    later = calculate(api).json()
    correction = calculate(api, {"lot_sheet": version_edit(later, lots=[
        {"key": "plumbing", "name": "Plomberie", "amount_ht": "18000"},
    ])}).json()

    detail = api.get(f'{VERSIONS}/{older["version"]["id"]}', headers=HEADERS).json()
    assert len(detail["lots"]) == 2 and detail["comment"] == "Devis de visite"
    assert detail["fees_ht"] == "2600.00"
    request = version_edit(correction, version_id=older["version"]["id"])
    assert api.post(f"{VERSIONS}/restore", headers=SECOND, json=request).status_code == 404
    assert api.post(f"{VERSIONS}/restore", headers=HEADERS, json=request | {
        "base_version_id": later["version"]["id"],
    }).status_code == 409
    restored = api.post(f"{VERSIONS}/restore", headers=HEADERS, json=request)
    assert restored.status_code == 200 and restored.json()["version"]["target"] == "restore"
    assert api.post(f"{VERSIONS}/restore", headers=HEADERS, json=request).json() == restored.json()
    assert len(snapshots) == 5 and snapshots[1]["result"] == original_result
    current = calculate(api).json()
    assert current["budget_ht"] == older["budget_ht"]
    assert current["price_per_m2_ht"] == older["price_per_m2_ht"]
    assert current["lots"] == older["lots"] and current["fees"] == older["fees"]
    assert current["calculation_inputs"]["area_m2"] == "80" and project["area_m2"] == "100"
    overview = api.get(f"{PROJECT_API}/overview", headers=HEADERS).json()
    assert overview["area_m2"] == "100" and overview["current_estimate"]["area_m2"] == "80"
    assert overview["current_estimate"]["budget_ht"] == older["budget_ht"]
    assert current["initial"]["id"] == first["version"]["id"]
    edited = calculate(api, {"correction": version_edit(current, target="budget", amount_ht="24000")}).json()
    assert edited["price_per_m2_ht"] == "300.00"
    project["area_m2"] = "110"
    changed = calculate(api).json()
    assert changed["budget_ht"] == "132000.00" and "calculation_inputs" not in changed


def test_restore_rejects_missing_versions_and_the_current_version(settings_store):
    api, _, snapshots, _ = settings_store
    first = calculate(api).json()
    missing = version_edit(first, version_id="999")
    assert api.post(f"{VERSIONS}/restore", headers=HEADERS, json=missing).status_code == 404
    assert api.post(f"{VERSIONS}/restore", headers=HEADERS, json=missing | {
        "version_id": first["version"]["id"],
    }).status_code == 422
    assert len(snapshots) == 1
