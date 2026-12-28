from datetime import date
from io import BytesIO

import httpx
import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app import main
from app.reference_import import MAX_IMPORT_BYTES

A = "1b2c3d4e-0000-0000-0000-000000000001"
B = "1b2c3d4e-0000-0000-0000-000000000002"
HEADERS = {"Authorization": "Bearer architect-a"}
OTHER = {"Authorization": "Bearer architect-b"}


@pytest.fixture
def library(monkeypatch):
    projects = {}

    def upstream(method, path, token, **kwargs):
        account = {"architect-a": A, "architect-b": B}.get(token)
        assert account is not None
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": account})
        assert path == "/rest/v1/cost_references"
        if method == "POST":
            assert kwargs["prefer"] == "resolution=ignore-duplicates,return=representation"
            assert kwargs["params"] == {"select": "id", "on_conflict": "id"}
            inserted = []
            for row in kwargs["json"]:
                assert "owner_id" not in row
                if row["id"] not in projects:
                    projects[row["id"]] = (account, row)
                    inserted.append({"id": row["id"]})
            return httpx.Response(201, json=inserted)
        params = kwargs["params"]
        source = [row for owner, row in projects.values() if account == owner]
        if "id" in params:
            query = params["id"]
            if query.startswith("in.("):
                ids = query.removeprefix("in.(").removesuffix(")").split(",")
                source = [row for row in source if row["id"] in ids]
            else:
                source = [row for row in source if query == f'eq.{row["id"]}']
        return httpx.Response(200, json=source)

    monkeypatch.setattr(main, "supabase_request", upstream)
    return TestClient(main.app), projects


def test_manual_reference_is_private_preserves_cost_sources_and_can_be_retried(library):
    client, _ = library
    data = {
        "name": "Atelier de Lyon", "completed_on": "2025-01-03", "area_m2": "75.00",
        "municipality": "Lyon", "department": "69", "region": "Auvergne-Rhône-Alpes",
        "work_type": "full_renovation", "initial_condition": "fair", "finish_level": "standard",
        "initial_ht": "90000", "retained_ht": "95000", "final_ht": "102000",
        "lot_costs": {"electricity": {"retained_ht": "2500", "quotes_ht": "3000", "final_ht": "0.00"}},
    }
    created = client.post("/api/references", json=data, headers=HEADERS)
    assert created.status_code == 201
    reference_id = created.json()["id"]
    restarted = client.post("/api/references", json=data | {"area_m2": "75"}, headers=HEADERS)
    assert restarted.status_code == 200 and restarted.json() == {"id": reference_id, "duplicate": True}
    detail = client.get(f"/api/references/{reference_id}", headers=HEADERS).json()["reference"]
    assert detail["initial_ht"] == "90000" and detail["retained_ht"] == "95000"
    assert detail["lot_costs"]["electricity"] == {"retained_ht": "2500", "quotes_ht": "3000", "final_ht": "0"}
    assert client.get(f"/api/references/{reference_id}", headers=OTHER).status_code == 404
    assert client.get("/api/references", headers=OTHER).json()["references"] == []
    assert client.get("/api/references", headers=HEADERS).json()["references"][0]["id"] == reference_id
    assert client.post("/api/references", json=data).status_code == 401
    assert client.post("/api/references", json=data | {"owner_id": B}, headers=HEADERS).status_code == 422
    assert client.post("/api/references", json=data, headers=HEADERS | {"Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert client.post("/api/references", json=data, headers=OTHER).json()["id"] != reference_id


def test_csv_accepts_good_rows_reports_invalid_ones_and_deduplicates(library):
    client, projects = library
    csv = (
        "\ufeffnom;surface_m2;date;departement;travaux;budget_retenu_ht;electricity_cout_final_ht\n"
        "Miromesnil;80,25;04/03/2024;01;Rénovation complète;0;\n"
        "Invalide;non;2024-03-04;;Imprévu;;;\n"
        "Atelier;90;2024-01-01;;Rafraîchissement;;0\n"
        "Atelier;90,00;2024-01-01;;refresh;;-0,00\n"
        "Chantier\0invalide;90;2024-01-01;;refresh;;0,00\n"
    )
    # A bad line does not block the valid neighbours.
    response = client.post("/api/references/import?format=csv", content=csv.encode(), headers=HEADERS)
    assert response.status_code == 200
    output = response.json()
    assert output["created"] == 2 and output["duplicates"] == 1
    assert output["errors"][0]["line"] == 3
    assert {"line": 6, "column": "nom", "message": "caractère non accepté"} in output["errors"]
    rows = {row["name"]: row for _, row in projects.values()}
    assert rows["Miromesnil"]["retained_ht"] == "0" and rows["Miromesnil"]["lot_costs"] == {}
    assert rows["Miromesnil"]["department"] == "01" and rows["Miromesnil"]["completed_on"] == "2024-03-04"
    assert rows["Atelier"]["retained_ht"] is None
    assert rows["Atelier"]["lot_costs"]["electricity"]["final_ht"] == "0"
    assert client.post("/api/references/import?format=csv", content=csv.encode(), headers=HEADERS).json()["created"] == 0


def test_preview_is_read_only_shows_cost_types_and_scopes_duplicates_to_the_account(library):
    client, projects = library
    contents = ("nom;surface_m2;commune;budget_retenu_ht;electricity_devis_ht\n"
                "Atelier fictif;80;Lyon;0;1350\n"
                "Atelier fictif;80,00;Lyon;0,00;1350\n"
                "Grange fictive;;Lyon;;\n"
                "Ligne invalide;-1;Lyon;;\n").encode()
    url = "/api/references/import?format=csv"
    preview_url = f"{url}&preview=true"
    assert client.post(preview_url, content=contents).status_code == 401
    assert client.post(preview_url, content=contents, headers=HEADERS | {"Sec-Fetch-Site": "cross-site"}).status_code == 403
    response = client.post(preview_url, content=contents, headers=HEADERS)
    assert response.status_code == 200 and response.headers["Cache-Control"] == "private, no-store"
    result = response.json()
    assert [row["line"] for row in result["rows"]] == [2, 3, 4]
    assert [row["duplicate"] for row in result["rows"]] == [False, True, False]
    assert result["rows"][0]["retained_ht"] == "0"
    assert result["rows"][0]["lot_costs"]["electricity"]["quotes_ht"] == "1350"
    assert result["rows"][2]["retained_ht"] is None and not result["rows"][2]["lot_costs"]
    assert result["errors"][0]["line"] == 5
    assert not projects
    assert client.post(f"{url}&line=2&line=5", content=contents, headers=HEADERS).status_code == 422
    assert not projects
    assert client.post(f"{url}&line=2", content=contents, headers=HEADERS).json()["created"] == 1
    assert [row["duplicate"] for row in client.post(preview_url, content=contents, headers=HEADERS).json()["rows"]] == [True, True, False]
    assert client.post(f"{url}&line=4", content=contents, headers=HEADERS).json()["created"] == 1
    assert all(row["duplicate"] for row in client.post(preview_url, content=contents, headers=HEADERS).json()["rows"])
    assert not client.post(preview_url, content=contents, headers=OTHER).json()["rows"][0]["duplicate"]
    assert len(projects) == 2


def test_excel_import_uses_first_sheet_and_reports_invalid_values_and_formulas(library):
    client, projects = library
    workbook = Workbook()
    sheet = workbook.active
    sheet.append(["nom", "surface_m2", "date", "budget_retenu_ht"])
    sheet.append(["Premier", 84, date(2024, 6, 12), 0])
    sheet.append(["Invalide", -8, None, None])
    sheet.append(["Formule", "=4+3", None, None])
    sheet.append(["Cellule isolée", 30])
    sheet.cell(row=5, column=100, value=45)
    workbook.create_sheet().append(["Feuille ignorée"])
    data = BytesIO()
    workbook.save(data)
    result = client.post("/api/references/import?format=xlsx", headers=HEADERS, content=data.getvalue())
    assert result.status_code == 200
    assert result.json() == {"created": 1, "duplicates": 0, "errors": [
        {"line": 3, "column": "surface_m2", "message": "nombre strictement positif attendu"},
        {"line": 4, "column": "", "message": "Formule non acceptée ou cellule hors du modèle."},
        {"line": 5, "column": "", "message": "Formule non acceptée ou cellule hors du modèle."},
    ]}
    first = next(iter(projects.values()))[1]
    assert first["completed_on"] == "2024-06-12" and first["retained_ht"] == "0"


def workbook_bytes(rows, title="Récapitulatif"):
    workbook = Workbook()
    workbook.active.title = title
    for row in rows:
        workbook.active.append(row)
    data = BytesIO()
    workbook.save(data)
    return data.getvalue()


def test_det_workbook_proposes_sources_then_imports_only_validated_assignments(library):
    client, projects = library
    content = workbook_bytes([
        ["Villa fictive"], ["Lot", "Désignation", "Entreprises", "Marchés signés", None, "Montants réglés"],
        [None, None, None, "HT", "TTC", "HT"], ["01", "Électricité", "Test", 100, 120, 10],
        ["02", "Équipement spécial", "Test", 350, 420, 20], ["02", "Foyer bois", "Test", 400, 480, 40],
        ["03", "Parquet, agencement, cuisine", "à définir", 0, 0, 0],
        ["04", "Fondations", "Test", "=100+1", 120, 0], [None, "Totaux", None, 850, 1020],
    ])
    url = "/api/references/import?format=xlsx&workbook=true"
    assert client.post(f"{url}&preview=true", content=content).status_code == 401
    response = client.post(f"{url}&preview=true", content=content, headers=HEADERS)
    assert response.status_code == 200 and not projects
    result = response.json()
    rows = result["workbook"]["rows"]
    assert result["workbook"]["profile"] == "det"
    assert rows[0]["suggestion"] == "electricity" and rows[0]["source"] == "Récapitulatif!D4"
    assert rows[1]["ambiguous_code"] and rows[2]["ambiguous_code"]
    assert rows[3]["amount_ht"] is None and rows[4]["amount_ht"] is None
    assert client.post(f"{url}&file_check={'0' * 64}", content=content, headers=HEADERS).status_code == 422
    base = f"{url}&file_check={result['file_check']}"
    assert client.post(f"{base}&assignment=4:electricity", content=content, headers=HEADERS).status_code == 422
    assert client.post(f"{base}&assignment=4:electricity&assignment=5:electricity&assignment=6:skip",
                       content=content, headers=HEADERS).status_code == 422
    assert not projects
    accepted = f"{base}&assignment=4:electricity&assignment=5:building_services&assignment=6:skip"
    assert client.post(accepted, content=content, headers=HEADERS).json()["created"] == 1
    assert client.post(accepted, content=content, headers=HEADERS).json()["duplicates"] == 1
    saved = next(iter(projects.values()))[1]
    assert saved["name"] == "Villa fictive" and saved["final_ht"] is None and saved["quotes_ht"] is None
    assert saved["lot_costs"]["electricity"]["quotes_ht"] == "100"
    assert saved["lot_costs"]["building_services"]["quotes_ht"] == "350"
    assert client.get(f"/api/references/{saved['id']}", headers=OTHER).status_code == 404


def test_pro_workbook_shows_validated_ttc_without_importing_it_as_ht(library):
    client, projects = library
    content = workbook_bytes([
        ["Atelier fictif"], ["Estimation prévisionnelle"], ["Lot", "Désignation", "Total TTC"],
        ["01", "Électricité", 42], [None, "Budget travaux validé (€TTC)", 500], [None, "m2 travaux", 80],
    ], "Synthèse")
    url = "/api/references/import?format=xlsx&workbook=true"
    preview = client.post(f"{url}&preview=true", content=content, headers=HEADERS).json()
    assert not projects and preview["workbook"]["profile"] == "pro"
    assert preview["workbook"]["approved_ttc"] == "500.00" and preview["workbook"]["approved_source"] == "Synthèse!C5"
    assert preview["workbook"]["area_m2"] == "80.00"
    assert client.post(f"{url}&file_check={preview['file_check']}", content=content, headers=HEADERS).json()["created"] == 1
    result = next(iter(projects.values()))[1]
    assert result["retained_ht"] is None and result["quotes_ht"] is None and result["lot_costs"] == {}


def test_det_never_uses_an_ht_column_from_the_next_group(library):
    client, projects = library
    content = workbook_bytes([
        ["Villa fictive"], ["Lot", "Désignation", "Marchés signés", "Montants réglés"],
        [None, None, "TTC", "HT"], ["1", "Électricité", 120, 35],
    ])
    url = "/api/references/import?format=xlsx&workbook=true"
    preview = client.post(f"{url}&preview=true", content=content, headers=HEADERS).json()
    assert preview["workbook"]["profile"] == "det" and not preview["workbook"]["rows"] and not projects
    incorrect = f"{url}&file_check={preview['file_check']}&assignment=4:electricity"
    assert client.post(incorrect, content=content, headers=HEADERS).status_code == 422 and not projects


def test_invalid_files_and_template_do_not_write_references(library):
    client, projects = library
    template = client.get("/api/references/template", headers=HEADERS)
    assert template.status_code == 200 and template.text.startswith("\ufeffnom;")
    assert "electricity_cout_final_ht" in template.text
    assert "shell_cout_final_ht" in template.text and "cleaning_cout_final_ht" in template.text
    assert "structure_cout_final_ht" not in template.text
    catalog = client.get("/api/references/catalog", headers=HEADERS).json()
    assert len(catalog) == 26 and list(catalog.values())[0] == "Curage"
    assert catalog["building_services"] == "CVC, plomberie" and catalog["cleaning"] == "Nettoyage"
    for format, contents in [("csv", b"first;unrecognized\na;b"), ("xlsx", b"invalid archive")]:
        result = client.post(f"/api/references/import?format={format}", content=contents, headers=HEADERS)
        assert result.status_code == 422
    assert client.post("/api/references/import?format=csv", content=b"a" * (MAX_IMPORT_BYTES + 1), headers=HEADERS).status_code == 413
    assert not projects
