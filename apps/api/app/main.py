import os
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from hashlib import sha256
from typing import Annotated, Literal
from uuid import UUID

import httpx
from fastapi import Cookie, Depends, FastAPI, Header, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from .estimation import (
    Criteria, GridPrice, MissingTariff, Price, Rate, Reference, Rules, cents, initial_estimate,
)

from .corrections import Correction, CorrectionTooLarge, Lot, LotRule, apply_correction, work_vat
from .fees import ArchitectFees, FeeBand, FeeDecision, FeeSettings, calculate_fees
from .reference_import import (
    ALL_LOT_NAMES, LOT_NAMES, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, ImportFormatError, ReferenceInput, ReferenceRow,
    csv_template, parse_reference_file, reference_record,
)
from .reference_workbook import inspect_workbook, workbook_reference
from .rule_settings import EstimationRules, PromoteTariff, Recalculate, SaveRules
from .work_lots import LotPlan, LotSheet, UnresolvedAllocation, apply_lot_sheet, propose_lots

app = FastAPI(title="Archi API", version="0.1.0")
bearer = HTTPBearer(auto_error=False)
CENT = Decimal("0.01")
SESSION = "archi_session"
INVITE = "archi_invite"
PROJECT_FIELDS = "id,name,address,area_m2,property_type"
WORK_FIELDS = "work_type,finish_level,initial_condition"


class EstimateInput(BaseModel):
    area_m2: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    price_per_m2_ht: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    vat_rate: Decimal = Field(ge=0, le=1, max_digits=7, decimal_places=6)


class EstimateOutput(BaseModel):
    budget_ht: Decimal
    vat: Decimal
    budget_ttc: Decimal


class SignIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=256)


def supabase_request(method: str, path: str, token: str | None = None, *, prefer: str | None = None, **kwargs):
    root = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_PUBLISHABLE_KEY")
    if not root or not key:
        raise HTTPException(503, "Supabase indisponible")
    headers = {"apikey": key}
    if prefer:
        headers["Prefer"] = prefer
    if token:
        headers["Authorization"] = f"Bearer {token}"
    try:
        return httpx.request(method, f"{root.rstrip('/')}{path}", headers=headers, timeout=5, **kwargs)
    except httpx.RequestError as exc:
        raise HTTPException(503, "Supabase indisponible") from exc


@app.exception_handler(RequestValidationError)
async def validation_error(_request, exc: RequestValidationError):
    errors = [{key: item[key] for key in ("loc", "msg", "type")} for item in exc.errors()]
    return JSONResponse(status_code=422, content={"detail": errors})


@app.get("/api/health")
def health():
    return {"status": "ok"}


def same_origin(request: Request):
    if request.headers.get("sec-fetch-site") not in (None, "none", "same-origin"):
        raise HTTPException(403, "Origine non autorisée")


def session_cookie(request: Request, response: Response, key: str, token: str, age: int, path: str):
    secure = request.url.scheme == "https" or os.getenv("VERCEL") == "1"
    response.set_cookie(key, token, max_age=age, path=path, httponly=True, secure=secure, samesite="strict")


def sign_in_response(request: Request, payload: dict):
    response = Response(status_code=204, headers={"Cache-Control": "no-store"})
    session_cookie(request, response, SESSION, payload["access_token"], payload["expires_in"], "/api")
    return response


@app.post("/api/auth/sign-in", dependencies=[Depends(same_origin)])
def sign_in(data: SignIn, request: Request):
    response = supabase_request(
        "POST", "/auth/v1/token?grant_type=password", json=data.model_dump()
    )
    if response.status_code in (400, 401, 403):
        raise HTTPException(401, "Identifiants invalides", headers={"Cache-Control": "no-store"})
    if response.status_code == 429:
        raise HTTPException(429, "Trop de tentatives")
    if not response.is_success:
        raise HTTPException(503, "Connexion indisponible")
    return sign_in_response(request, response.json())


class Activation(BaseModel):
    token_hash: str | None = Field(default=None, min_length=16, max_length=256)
    password: str = Field(min_length=12, max_length=72)


@app.post("/api/auth/activate", dependencies=[Depends(same_origin)])
def activate(data: Activation, request: Request, invite: Annotated[str | None, Cookie(alias=INVITE)] = None):
    token = invite
    if data.token_hash:
        verified = supabase_request(
            "POST", "/auth/v1/verify", json={"type": "invite", "token_hash": data.token_hash},
        )
        if verified.status_code in (400, 401, 403, 422):
            raise HTTPException(401, "Invitation invalide ou expirée")
        if not verified.is_success:
            raise HTTPException(503, "Activation momentanément indisponible")
        token = verified.json()["access_token"]
    if not token:
        raise HTTPException(401, "Invitation requise")
    try:
        result = supabase_request("PUT", "/auth/v1/user", token, json={"password": data.password})
    except HTTPException:
        result = None
    outgoing = JSONResponse(
        {"detail": "Activation indisponible", "retry_with_session": True},
        status_code=503, headers={"Cache-Control": "no-store"},
    )
    if result is not None and result.is_success:
        outgoing = Response(status_code=204, headers={"Cache-Control": "no-store"})
        outgoing.delete_cookie(INVITE, path="/api/auth/activate")
    elif result is not None and result.status_code in (400, 422):
        outgoing = JSONResponse(
            {"detail": "Mot de passe refusé", "retry_with_session": True},
            status_code=422, headers={"Cache-Control": "no-store"},
        )
    elif result is not None and result.status_code in (401, 403):
        outgoing = JSONResponse(
            {"detail": "Invitation expirée"}, status_code=401, headers={"Cache-Control": "no-store"},
        )
        outgoing.delete_cookie(INVITE, path="/api/auth/activate")
    if data.token_hash and outgoing.status_code in (422, 503):
        session_cookie(request, outgoing, INVITE, token, 600, "/api/auth/activate")
    return outgoing


@app.post("/api/auth/sign-out", dependencies=[Depends(same_origin)])
def sign_out(session: Annotated[str | None, Cookie(alias=SESSION)] = None):
    if session:
        try:
            supabase_request("POST", "/auth/v1/logout?scope=local", session)
        except HTTPException:
            pass  # Clear the browser session even if Supabase is unavailable.
    response = Response(status_code=204, headers={"Cache-Control": "no-store"})
    response.delete_cookie(SESSION, path="/api")
    return response


def require_identity(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    session: Annotated[str | None, Cookie(alias=SESSION)] = None,
):
    token = credentials.credentials if credentials else session
    if token is None:
        raise HTTPException(401, "Connexion requise")
    response = supabase_request("GET", "/auth/v1/user", token)
    if response.status_code in (400, 401, 403):
        raise HTTPException(401, "Session invalide")
    if not response.is_success:
        raise HTTPException(503, "Vérification indisponible")
    return Identity(token, response.json().get("id"))


@dataclass(frozen=True)
class Identity:
    token: str
    user_id: str | None


def require_user(identity: Annotated[Identity, Depends(require_identity)]):
    return identity.token


UserToken = Annotated[str, Depends(require_user)]


def private_json(data):
    return JSONResponse(data, headers={"Cache-Control": "private, no-store"})


@app.get("/api/projects")
def projects(token: UserToken):
    response = supabase_request("GET", "/rest/v1/rpc/list_projects", token)
    if not response.is_success:
        raise HTTPException(503, "Projets indisponibles")
    return private_json(response.json())


class ProjectDetails(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    name: str = Field(min_length=1, max_length=200)
    address: str = Field(min_length=1, max_length=500)
    area_m2: Decimal = Field(gt=0, max_digits=10, decimal_places=2)
    property_type: str = Field(min_length=1, max_length=100)


def project_record(response: httpx.Response):
    if not response.is_success:
        raise HTTPException(503, "Projet indisponible")
    rows = response.json()
    if not rows:
        raise HTTPException(404, "Projet introuvable")
    return rows[0]


def project_response(response: httpx.Response):
    return private_json(project_record(response))


class ProjectCreate(ProjectDetails):
    id: UUID


@app.post("/api/projects", dependencies=[Depends(same_origin)])
def create_project(data: ProjectCreate, token: UserToken):
    response = supabase_request(
        "POST", "/rest/v1/projects", token,
        prefer="resolution=ignore-duplicates,return=representation",
        params={"select": PROJECT_FIELDS, "on_conflict": "id"},
        json=data.model_dump(mode="json"),
    )
    if not response.is_success:
        raise HTTPException(503, "Création indisponible")
    if response.json():
        return JSONResponse(response.json()[0], status_code=201, headers={"Cache-Control": "no-store"})

    # A client retry after a lost response must not create another project.
    existing = supabase_request(
        "GET", "/rest/v1/projects", token,
        params={"select": PROJECT_FIELDS, "id": f"eq.{data.id}"},
    )
    if not existing.is_success:
        raise HTTPException(503, "Création indisponible")
    if not existing.json():
        raise HTTPException(409, "Impossible de réutiliser cette demande")
    return private_json(existing.json()[0])


@app.get("/api/projects/{project_id}")
def get_project(project_id: UUID, token: UserToken):
    return private_json(read_project(project_id, token))


def read_project(project_id: UUID, token: str):
    return project_record(supabase_request(
        "GET", "/rest/v1/projects", token,
        params={"select": f"{PROJECT_FIELDS},status,approved_estimate_version_id,estimate:estimates(status,{WORK_FIELDS})",
                "id": f"eq.{project_id}"},
    ))


@app.get("/api/projects/{project_id}/overview")
def project_overview(project_id: UUID, token: UserToken):
    project = read_project(project_id, token)
    latest = estimate_versions(project_id, token, order="id.desc", limit=1)
    current_estimate = None
    if latest:
        row = latest[0]
        result = row["result"]
        fees = result.get("fees") or {}
        current_estimate = {
            "budget_ht": result["budget_ht"],
            "price_per_m2_ht": result["price_per_m2_ht"],
            "area_m2": str(inputs_used(row).area_m2),
            "fees_ht": fees.get("amount_ht"),
            "fee_pending": fees.get("decision_required", False),
        }
    approved_id = project.pop("approved_estimate_version_id", None)
    if approved_id is not None and current_estimate is not None:
        approved = latest if latest[0]["id"] == approved_id else estimate_versions(
            project_id, token, id=f"eq.{approved_id}", limit=1,
        )
        if approved:
            baseline = approved[0]["result"]["budget_ht"]
            current_estimate["approved_budget"] = {
                "name": approved[0].get("name"), "budget_ht": baseline,
                "difference_ht": str(cents(Decimal(current_estimate["budget_ht"]) - Decimal(baseline))),
            }
    return private_json({**project, "current_estimate": current_estimate})


@app.put("/api/projects/{project_id}", dependencies=[Depends(same_origin)])
def update_project(project_id: UUID, data: ProjectDetails, token: UserToken):
    return project_response(supabase_request(
        "PATCH", "/rest/v1/projects", token, prefer="return=representation",
        params={"select": PROJECT_FIELDS, "id": f"eq.{project_id}"},
        json=data.model_dump(mode="json"),
    ))


class ProjectStatusUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["draft", "in_progress", "sent", "accepted", "refused", "archived"]


@app.patch("/api/projects/{project_id}/status", dependencies=[Depends(same_origin)])
def update_project_status(project_id: UUID, data: ProjectStatusUpdate, token: UserToken):
    return project_response(supabase_request(
        "PATCH", "/rest/v1/projects", token, prefer="return=representation",
        params={"select": "status,updated_at", "id": f"eq.{project_id}"},
        json=data.model_dump(),
    ))


@app.delete("/api/projects/{project_id}", dependencies=[Depends(same_origin)], status_code=204)
def delete_project(project_id: UUID, token: UserToken):
    result = supabase_request(
        "DELETE", "/rest/v1/projects", token, prefer="return=representation",
        params={"select": "id", "id": f"eq.{project_id}"},
    )
    if not result.is_success:
        raise HTTPException(503, "Suppression indisponible")
    if not result.json():
        raise HTTPException(404, "Projet introuvable")
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


class WorkCriteriaUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    work_type: Literal["refresh", "partial_renovation", "full_renovation", "heavy_restructuring"] | None = None
    finish_level: Literal["economy", "standard", "premium"] | None = None
    initial_condition: Literal["good", "fair", "poor"] | None = None


@app.patch("/api/projects/{project_id}/work-criteria", dependencies=[Depends(same_origin)])
def update_work_criteria(project_id: UUID, data: WorkCriteriaUpdate, token: UserToken):
    changes = data.model_dump(exclude_unset=True)
    if not changes or any(value is None for value in changes.values()):
        raise HTTPException(422, "Choisissez une valeur pour les critères modifiés")
    result = supabase_request(
        "PATCH", "/rest/v1/estimates", token, prefer="return=representation",
        params={"select": WORK_FIELDS, "project_id": f"eq.{project_id}", "status": "eq.draft"},
        json=changes,
    )
    if not result.is_success:
        raise HTTPException(503, "Enregistrement du brouillon indisponible")
    rows = result.json()
    if not rows:
        raise HTTPException(404, "Brouillon introuvable")
    return private_json(rows[0])


@app.get("/api/rules")
def rules(token: UserToken):
    personal = supabase_request("GET", "/rest/v1/architect_rules", token, params={"select": "rules", "limit": "1"})
    if not personal.is_success:
        raise HTTPException(503, "Règles indisponibles")
    if personal.json():
        return private_json({"source": "personal", "rules": personal.json()[0]["rules"]})
    defaults = supabase_request("GET", "/rest/v1/default_rules", token, params={"select": "rules", "id": "eq.1"})
    if not defaults.is_success or not defaults.json():
        raise HTTPException(503, "Règles indisponibles")
    return private_json({"source": "default", "rules": defaults.json()[0]["rules"]})


class CalculateInitial(BaseModel):
    model_config = ConfigDict(extra="forbid")
    manual_price: Price | None = None
    vat_rate: Rate | None = None
    use_grid: bool = False
    fee_settings: FeeSettings | None = None
    fee_decision: FeeDecision | None = None
    correction: Correction | None = None
    lot_sheet: LotSheet | None = None
    recalculate: Recalculate | None = None


def database_rows(path: str, token: str, params: dict):
    response = supabase_request("GET", f"/rest/v1/{path}", token, params=params)
    if not response.is_success:
        raise HTTPException(503, "Données de l’estimation indisponibles")
    return response.json()


def rule_rows(token: str):
    defaults = database_rows("default_rules", token, {"id": "eq.1", "select": "rules,revision"})
    personal = database_rows("architect_rules", token, {"select": "rules,revision,changed_at", "limit": 1})
    if not defaults:
        raise HTTPException(503, "Règles par défaut indisponibles")
    return defaults[0], personal[0] if personal else None


def load_rule_values(token: str):
    default, personal = rule_rows(token)
    if personal:
        return default["rules"] | personal["rules"], "personal", personal.get("revision", 1)
    return default["rules"], "default", default.get("revision", 1)


def pinned_rules(result: dict, token: str):
    if result.get("rule_version"):
        return result["rules"]
    # Previous versions have their calculation rules but no lot tariff or fee baseline.
    defaults = database_rows("default_rule_versions", token, {"revision": "eq.1", "select": "rules"})
    return (defaults[0]["rules"] if defaults else {}) | result.get("rules", {})


def settings_fields(values: dict) -> dict:
    return {key: values[key] for key in EstimationRules.model_fields if key in values}


@app.get("/api/settings/rules")
def estimate_settings(token: UserToken):
    default, personal = rule_rows(token)
    return private_json({
        "rules": settings_fields(default["rules"] | (personal["rules"] if personal else {})),
        "revision": personal["revision"] if personal else 0,
        "changed_at": personal["changed_at"] if personal else None,
    })


@app.get("/api/settings/rules/history")
def rule_history(token: UserToken, before: Annotated[int | None, Query(gt=0)] = None):
    filters = {"revision": f"lt.{before}"} if before is not None else {}
    rows = database_rows("architect_rule_versions", token, {
        "select": "revision,changed_at,rules", "order": "revision.desc", "limit": 21, **filters,
    })
    defaults = database_rows("default_rule_versions", token, {"revision": "eq.1", "select": "rules"})
    default_values = defaults[0]["rules"] if defaults else {}
    versions = [row | {"rules": settings_fields(default_values | row["rules"])} for row in rows[:20]]
    return private_json({"versions": versions, "before": rows[19]["revision"] if len(rows) > 20 else None})


def write_rules(identity: Identity, data: SaveRules):
    result = estimate_server_rpc("save_architect_rules", {
        "p_owner_id": identity.user_id, "p_base_revision": data.base_revision,
        "p_rules": data.rules.model_dump(mode="json"),
    }, "Enregistrement des règles indisponible")
    if result is None:
        raise HTTPException(409, {"code": "rules_changed", "message": "Les règles ont changé depuis l’ouverture."})
    return result


@app.put("/api/settings/rules", dependencies=[Depends(same_origin)])
def update_estimate_settings(data: SaveRules, identity: Annotated[Identity, Depends(require_identity)]):
    return private_json(write_rules(identity, data))


def load_cost_references(token: str):
    references = []
    cursor = None
    while True:
        params = {"select": ",".join(Reference.model_fields), "order": "id.asc", "limit": 500}
        if cursor:
            params["id"] = f"gt.{cursor}"
        page = database_rows("cost_references", token, params)
        for row in page:
            try:
                references.append(Reference.model_validate(row))
            except ValidationError:
                # Reject incomplete legacy or directly inserted malformed reference values without losing valid rows.
                continue
        if len(page) < 500:
            return references
        cursor = page[-1]["id"]


REFERENCE_FIELDS = ",".join(Reference.model_fields) + ",initial_ht"
REFERENCE_CARD_FIELDS = (
    "id,name,completed_on,area_m2,municipality,department,region,work_type,finish_level,"
    "initial_condition,initial_ht,final_ht,quotes_ht,retained_ht"
)


@app.get("/api/references")
def list_references(token: UserToken, page: Annotated[int, Query(ge=1, le=10000)] = 1):
    rows = database_rows("cost_references", token, {
        "select": REFERENCE_CARD_FIELDS, "order": "completed_on.desc.nullslast,id.asc",
        "limit": 25, "offset": (page - 1) * 24,
    })
    return private_json({"references": rows[:24], "next": page + 1 if len(rows) == 25 and page < 10000 else None})


@app.get("/api/references/catalog")
def reference_catalog(_token: UserToken):
    return private_json(LOT_NAMES)


@app.get("/api/references/template")
def reference_template(_token: UserToken):
    return Response(csv_template(), media_type="text/csv", headers={
        "Content-Disposition": 'attachment; filename="archi-references.csv"', "Cache-Control": "private, no-store",
    })


@app.get("/api/references/{reference_id}")
def get_reference(reference_id: UUID, token: UserToken):
    rows = database_rows("cost_references", token, {"select": REFERENCE_FIELDS, "id": f"eq.{reference_id}"})
    if not rows:
        raise HTTPException(404, "Référence introuvable")
    return private_json({"reference": rows[0], "lot_names": ALL_LOT_NAMES})


def insert_references(references: list[ReferenceInput], identity: Identity):
    if not identity.user_id:
        raise HTTPException(503, "Enregistrement de références indisponible")
    rows = [reference_record(reference, identity.user_id) for reference in references]
    unique = {row["id"]: row for row in rows}
    response = supabase_request(
        "POST", "/rest/v1/cost_references", identity.token,
        prefer="resolution=ignore-duplicates,return=representation",
        params={"select": "id", "on_conflict": "id"}, json=list(unique.values()),
    )
    if not response.is_success:
        raise HTTPException(503, "Enregistrement de références indisponible")
    return rows, len(response.json())


@app.post("/api/references", dependencies=[Depends(same_origin)])
def create_reference(data: ReferenceInput, identity: Annotated[Identity, Depends(require_identity)]):
    rows, inserted = insert_references([data], identity)
    return JSONResponse({"id": rows[0]["id"], "duplicate": not inserted},
                        status_code=201 if inserted else 200, headers={"Cache-Control": "private, no-store"})


def preview_reference_rows(rows: list[ReferenceRow], identity: Identity):
    if not identity.user_id:
        raise HTTPException(503, "Aperçu des références indisponible")
    records = [reference_record(row.reference, identity.user_id) for row in rows]
    ids = list(dict.fromkeys(record["id"] for record in records))
    seen = set()
    for offset in range(0, len(ids), 80):
        existing = database_rows("cost_references", identity.token, {
            "select": "id", "id": f"in.({','.join(ids[offset:offset + 80])})",
        })
        seen.update(record["id"] for record in existing)
    preview = []
    fields = ("name", "municipality", "area_m2", "initial_ht", "retained_ht", "quotes_ht", "final_ht")
    for row, record in zip(rows, records, strict=True):
        preview.append({
            "line": row.line, "duplicate": record["id"] in seen,
            **{field: record[field] for field in fields},
            "lot_costs": {key: values for key, values in record["lot_costs"].items()
                          if any(value is not None for value in values.values())},
        })
        seen.add(record["id"])
    return preview


def process_reference_import(
    data: bytes, format: Literal["csv", "xlsx"], identity: Identity, preview: bool, selected: list[int] | None,
):
    try:
        valid, errors = parse_reference_file(data, format)
    except ImportFormatError as exc:
        raise HTTPException(422, str(exc)) from exc
    if preview:
        return private_json({"rows": preview_reference_rows(valid, identity), "errors": errors,
                             "lot_names": ALL_LOT_NAMES})
    if selected is not None:
        wanted = set(selected)
        valid = [row for row in valid if row.line in wanted]
        if len(valid) != len(wanted):
            raise HTTPException(422, "La sélection comporte une ligne invalide. Analysez à nouveau le fichier.")
    inserted = insert_references([row.reference for row in valid], identity)[1] if valid else 0
    return private_json({"created": inserted, "duplicates": len(valid) - inserted, "errors": errors})


def process_workbook_import(data: bytes, identity: Identity, preview: bool, assignments: list[str], viewed: str | None):
    try:
        candidate = inspect_workbook(data)
        if candidate is None and preview:
            return None
        if candidate is None:
            raise ImportFormatError("Le profil du classeur n’est plus reconnu. Analysez à nouveau le fichier.")
        fingerprint = sha256(data).hexdigest()
        if preview:
            return private_json({"workbook": candidate.model_dump(mode="json"), "file_check": fingerprint,
                                 "profile_account": identity.user_id, "lot_names": LOT_NAMES})
        if viewed != fingerprint:
            raise ImportFormatError("Le fichier a changé. Analysez à nouveau le classeur.")
        reference = workbook_reference(candidate, assignments)
    except ImportFormatError as exc:
        raise HTTPException(422, str(exc)) from exc
    _, created = insert_references([reference], identity)
    return private_json({"created": created, "duplicates": 1 - created, "errors": []})


@app.post("/api/references/import", dependencies=[Depends(same_origin)])
async def import_references(
    request: Request, identity: Annotated[Identity, Depends(require_identity)], format: Literal["csv", "xlsx"],
    preview: bool = False,
    line: Annotated[list[Annotated[int, Field(ge=2, le=MAX_IMPORT_ROWS * 4)]] | None, Query(max_length=MAX_IMPORT_ROWS)] = None,
    workbook: bool = False,
    assignment: Annotated[list[Annotated[str, Field(max_length=90)]] | None, Query(max_length=200)] = None,
    file_check: Annotated[str | None, Query(pattern="^[0-9a-f]{64}$")] = None,
):
    if (workbook and (format != "xlsx" or line is not None)) or (not workbook and (assignment or file_check)):
        raise HTTPException(422, "La sélection ne correspond pas au format du fichier.")
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > MAX_IMPORT_BYTES:
            raise HTTPException(413, "Le fichier ne doit pas dépasser 3 Mo.")
        data.extend(chunk)
    if format == "xlsx" and workbook:
        result = await run_in_threadpool(process_workbook_import, bytes(data), identity, preview, assignment or [], file_check)
        if result is not None:
            return result
    return await run_in_threadpool(process_reference_import, bytes(data), format, identity, preview, line)


def estimate_server_rpc(action: str, payload: dict, error: str):
    root = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_SERVER_KEY")
    if not root or not key or not payload.get("p_owner_id", payload.get("p_architect_id")):
        raise HTTPException(503, error)
    headers = {"apikey": key}
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {key}"
    try:
        response = httpx.post(f"{root.rstrip('/')}/rest/v1/rpc/{action}", headers=headers, timeout=5, json=payload)
    except httpx.RequestError as exc:
        raise HTTPException(503, error) from exc
    if not response.is_success:
        raise HTTPException(503, error)
    return response.json()


def save_version(
    project_id: UUID, user_id: str | None, criteria: Criteria, snapshot: dict, base_version_id: int | None,
) -> bool:
    return estimate_server_rpc("save_initial_estimate", {
        "p_project_id": str(project_id), "p_architect_id": user_id,
        "p_inputs": criteria.model_dump(mode="json"), "p_result": snapshot,
        "p_base_version_id": base_version_id,
    }, "Enregistrement de l’estimation indisponible") is True


def estimate_versions(project_id: UUID, token: str, **filters):
    return database_rows("estimate_versions", token, {
        "select": "id,inputs,result,created_at,name", "project_id": f"eq.{project_id}", **filters,
    })


def project_criteria(project_id: UUID, token: str) -> Criteria:
    rows = database_rows("projects", token, {
        "select": f"area_m2,address,estimate:estimates(status,{WORK_FIELDS})", "id": f"eq.{project_id}",
    })
    if not rows:
        raise HTTPException(404, "Projet introuvable")
    project = rows[0]
    draft = project["estimate"]
    if not draft or draft["status"] != "draft" or any(draft.get(key) is None for key in WORK_FIELDS.split(",")):
        raise HTTPException(409, {"code": "criteria_missing", "message": "Complétez les critères des travaux."})
    return Criteria.model_validate({"area_m2": project["area_m2"], "address": project["address"], **draft})


def inputs_used(row: dict) -> Criteria:
    return Criteria.model_validate(row["result"].get("calculation_inputs", row["inputs"]))


class RestoreVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    version_id: int = Field(gt=0, le=9223372036854775807)
    base_version_id: int = Field(gt=0, le=9223372036854775807)


class VersionName(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str | None = Field(max_length=80)


class ApproveVersion(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version_id: int | None = Field(gt=0, le=9223372036854775807)
    expected_version_id: int | None = Field(gt=0, le=9223372036854775807)


@app.get("/api/projects/{project_id}/versions")
def project_versions(
    project_id: UUID, token: UserToken,
    before: Annotated[int | None, Query(gt=0, le=9223372036854775807)] = None,
):
    project = database_rows("projects", token, {"select": "id,approved_estimate_version_id", "id": f"eq.{project_id}"})
    if not project:
        raise HTTPException(404, "Projet introuvable")
    filters = {"id": f"lt.{before}"} if before is not None else {}
    rows = estimate_versions(project_id, token, order="id.desc", limit=21, **filters)
    latest = rows[:1] if before is None else estimate_versions(project_id, token, order="id.desc", limit=1)
    first = estimate_versions(project_id, token, order="id.asc", limit=1)
    versions = [version_summary(row) for row in rows[:20]]
    approved = project[0].get("approved_estimate_version_id")
    return private_json({
        "versions": versions, "before": versions[-1]["id"] if len(rows) > 20 else None,
        "current": str(latest[0]["id"]) if latest else None,
        "initial": str(first[0]["id"]) if first else None,
        "approved": str(approved) if approved is not None else None,
    })


@app.get("/api/projects/{project_id}/versions/{version_id}")
def project_version(project_id: UUID, version_id: int, token: UserToken):
    if not 0 < version_id <= 9223372036854775807:
        raise HTTPException(404, "Version introuvable")
    rows = estimate_versions(project_id, token, id=f"eq.{version_id}", limit=1)
    if not rows:
        raise HTTPException(404, "Version introuvable")
    row = rows[0]
    result = row["result"]
    fees = result.get("fees") or {}
    return private_json(version_summary(row) | {
        "fees_ht": fees.get("amount_ht"), "fee_pending": fees.get("decision_required", False),
        "lots": [{key: lot[key] for key in ("key", "name", "amount_ht")} for lot in result.get("lots", [])],
        "area_m2": str(inputs_used(row).area_m2),
    })


@app.patch("/api/projects/{project_id}/versions/{version_id}", dependencies=[Depends(same_origin)])
def rename_project_version(project_id: UUID, version_id: int, data: VersionName, token: UserToken):
    if not 0 < version_id <= 9223372036854775807:
        raise HTTPException(404, "Version introuvable")
    response = supabase_request("PATCH", "/rest/v1/estimate_versions", token, prefer="return=representation",
                                params={"project_id": f"eq.{project_id}", "id": f"eq.{version_id}", "select": "id,name"},
                                json={"name": data.name or None})
    if not response.is_success:
        raise HTTPException(503, "Nom de la version indisponible")
    rows = response.json()
    if not rows:
        raise HTTPException(404, "Version introuvable")
    return private_json({"id": str(rows[0]["id"]), "name": rows[0]["name"]})


@app.put("/api/projects/{project_id}/approved-version", dependencies=[Depends(same_origin)])
def approve_project_version(project_id: UUID, data: ApproveVersion, token: UserToken):
    project = read_project(project_id, token)
    approved = project.get("approved_estimate_version_id")
    if approved != data.version_id:
        if approved != data.expected_version_id:
            raise HTTPException(409, "Le budget validé a changé. Actualisez l’historique.")
        if data.version_id is not None and not estimate_versions(project_id, token, id=f"eq.{data.version_id}", limit=1):
            raise HTTPException(404, "Version introuvable")
        response = supabase_request(
            "PATCH", "/rest/v1/projects", token, prefer="return=representation",
            params={"id": f"eq.{project_id}", "select": "id",
                    "approved_estimate_version_id": "is.null" if approved is None else f"eq.{approved}"},
            json={"approved_estimate_version_id": data.version_id},
        )
        if not response.is_success:
            raise HTTPException(503, "Budget validé indisponible")
        if not response.json():
            raise HTTPException(409, "Le budget validé a changé. Actualisez l’historique.")
    return private_json({"approved": str(data.version_id) if data.version_id is not None else None})


@app.post("/api/projects/{project_id}/versions/restore", dependencies=[Depends(same_origin)])
def restore_project_version(
    project_id: UUID, data: RestoreVersion, identity: Annotated[Identity, Depends(require_identity)],
):
    token = identity.token
    criteria = project_criteria(project_id, token)
    latest = estimate_versions(project_id, token, order="id.desc", limit=1)
    marker = data.model_dump(mode="json") | {"target": "restore"}
    event = latest[0]["result"].get("correction", {}) if latest else {}
    if latest and all(event.get(key) == value for key, value in marker.items()):
        return private_json({"version": version_summary(latest[0])})
    if not latest or latest[0]["id"] != data.base_version_id:
        raise HTTPException(409, "La version courante a changé. Actualisez l’historique.")
    if data.version_id == data.base_version_id:
        raise HTTPException(422, "Cette version est déjà courante.")
    source = estimate_versions(project_id, token, id=f"eq.{data.version_id}", limit=1)
    if not source:
        raise HTTPException(404, "Version introuvable")
    row = source[0]
    snapshot = row["result"] | {
        "correction": marker | {"comment": version_summary(row)["comment"]},
        "calculation_inputs": inputs_used(row).model_dump(mode="json"),
        "adjusted": True,
    }
    if not save_version(project_id, identity.user_id, criteria, snapshot, data.base_version_id):
        raise HTTPException(409, "La version courante a changé. Actualisez l’historique.")
    saved = estimate_versions(project_id, token, order="id.desc", limit=1,
                              **{"result->correction->>request_id": f"eq.{data.request_id}"})
    if not saved:
        raise HTTPException(503, "Version restaurée indisponible")
    return private_json({"version": version_summary(saved[0])})


@app.post("/api/projects/{project_id}/tariff-rule", dependencies=[Depends(same_origin)])
def promote_project_tariff(project_id: UUID, data: PromoteTariff, identity: Annotated[Identity, Depends(require_identity)]):
    token = identity.token
    rows = estimate_versions(project_id, token, id=f"eq.{data.version_id}", limit=1)
    if not rows:
        raise HTTPException(404, "Version introuvable")
    row = rows[0]
    snapshot = row["result"]
    if snapshot.get("source") != "manual":
        raise HTTPException(422, "Seul un tarif saisi manuellement peut devenir une règle.")
    criteria = inputs_used(row)
    target = GridPrice(
        work_type=criteria.work_type, finish_level=criteria.finish_level,
        initial_condition=criteria.initial_condition,
        price=snapshot.get("source_unit_price", snapshot["price_per_m2_ht"]),
    )
    if target.price != data.price:
        raise HTTPException(409, {"code": "draft_changed", "message": "Le tarif de cette version a changé."})
    defaults, personal = rule_rows(token)
    values = defaults["rules"] | (personal["rules"] if personal else {})
    existing = next((GridPrice.model_validate(tariff) for tariff in values["prices"]
                     if (tariff["work_type"], tariff["finish_level"], tariff["initial_condition"]) ==
                     (target.work_type, target.finish_level, target.initial_condition)), None)
    if existing is not None:
        if existing.price == target.price:
            return private_json({"saved": True})
        raise HTTPException(409, {"code": "tariff_exists", "message": "Un tarif existe déjà pour cette combinaison."})
    updated = EstimationRules.model_validate(settings_fields(values | {"prices": [*values["prices"], target]}))
    write_rules(identity, SaveRules(base_revision=personal["revision"] if personal else 0, rules=updated))
    return private_json({"saved": True})


def version_summary(row: dict) -> dict:
    result = row["result"]
    correction = result.get("correction")
    return {
        "id": str(row["id"]), "created_at": row["created_at"],
        "budget_ht": result["budget_ht"], "price_per_m2_ht": result["price_per_m2_ht"],
        "comment": correction["comment"] if correction else "",
        "target": correction["target"] if correction else None,
        "source": result["source"],
        "name": row.get("name"),
    }


def lot_rules(result: dict, token: str) -> list[LotRule]:
    values = pinned_rules(result, token)
    return [LotRule.model_validate(item) for item in values.get("lot_fallback", [])]


def build_lot_plan(result: dict, criteria: Criteria, token: str) -> LotPlan | None:
    if result.get("lot_plan_initialized") or result.get("lots"):
        return None
    values = pinned_rules(result, token)
    weights = [LotRule.model_validate(item) for item in values.get("lot_fallback", [])]
    if not weights:
        return None
    return propose_lots(criteria, Decimal(result["budget_ht"]), weights, Rules.model_validate(values),
                        load_cost_references(token))


def result_with_versions(project_id: UUID, token: str, row: dict):
    initial = estimate_versions(project_id, token, order="id.asc", limit=1)[0]
    result = row["result"]
    delta = Decimal(result["budget_ht"]) - Decimal(initial["result"]["budget_ht"])
    initial_budget = Decimal(initial["result"]["budget_ht"])
    try:
        plan = build_lot_plan(result, inputs_used(row), token)
    except ValidationError as exc:
        raise HTTPException(503, "Répartition des lots indisponible") from exc
    return private_json(result | {
        "version": version_summary(row), "initial": version_summary(initial),
        "difference_ht": str(delta), "difference_rate": str(delta / initial_budget) if initial_budget else None,
        "lot_options": [
            lot.model_dump(mode="json") for lot in plan.lots
            if plan.conflict or lot.amount_ht or lot.key in plan.references
        ] if plan else result.get("lots", []),
        "lot_catalog": [{"key": key, "name": name} for key, name in LOT_NAMES.items()],
        "lot_references": (
            {key: [ref.model_dump(mode="json") for ref in refs] for key, refs in plan.references.items()}
            if plan else result.get("lot_plan", {}).get("references", {})
        ),
        "lot_conflict": plan.conflict if plan else None,
    })


@app.get("/api/projects/{project_id}/estimate-versions")
def correction_history(
    project_id: UUID, identity: Annotated[Identity, Depends(require_identity)],
    before: Annotated[int | None, Query(gt=0)] = None,
):
    token = identity.token
    if not database_rows("projects", token, {"select": "id", "id": f"eq.{project_id}"}):
        raise HTTPException(404, "Projet introuvable")
    filters = {"id": f"lt.{before}"} if before is not None else {}
    rows = estimate_versions(project_id, token, order="id.desc", limit=21, **filters,
                             **{"result->correction": "not.is.null"})
    versions = [version_summary(row) for row in rows[:20]]
    return private_json({"versions": versions, "before": versions[-1]["id"] if len(rows) > 20 else None})


@app.post("/api/projects/{project_id}/initial-estimate", dependencies=[Depends(same_origin)])
def calculate_initial(
    project_id: UUID, data: CalculateInitial, identity: Annotated[Identity, Depends(require_identity)],
    with_versions: Annotated[bool, Header(alias="X-Archi-Versions")] = False,
):
    token = identity.token
    criteria = project_criteria(project_id, token)
    previous = estimate_versions(project_id, token, order="id.desc", limit=1)
    last = previous[0] if previous else None
    if data.fee_settings is not None and data.fee_decision is not None:
        raise HTTPException(422, "Choisissez une seule modification des honoraires")
    same_inputs = last is not None and Criteria.model_validate(last["inputs"]) == criteria
    recalculate = data.recalculate
    recalculate_works = not same_inputs or data.manual_price is not None or data.use_grid or recalculate is not None
    fee_action = data.fee_settings is not None or data.fee_decision is not None
    prior = last["result"] if last else {}
    calculation = inputs_used(last) if last and not recalculate_works else criteria
    correction = data.correction
    lot_sheet = data.lot_sheet
    edit = correction or lot_sheet or recalculate
    if sum(value is not None for value in (correction, lot_sheet, recalculate)) > 1:
        raise HTTPException(422, "Enregistrez une seule correction à la fois")
    if edit:
        if fee_action or data.vat_rate is not None or data.manual_price is not None or data.use_grid:
            raise HTTPException(422, "Enregistrez une seule correction à la fois")
        saved_correction = prior.get("correction", {})
        already_saved = (
            all(saved_correction.get(key) == value for key, value in correction.model_dump(mode="json").items())
            if correction else saved_correction.get("target") == ("rules" if recalculate else "lots")
            and saved_correction.get("request_id") == str(edit.request_id)
        )
        if same_inputs and already_saved:
            return result_with_versions(project_id, token, last) if with_versions else private_json(prior)
        if not same_inputs or str(edit.base_version_id) != str(last["id"]):
            raise HTTPException(409, {"code": "draft_changed", "message": "Le résultat a changé. Actualisez-le."})
    elif last and not recalculate_works and data.vat_rate is None and not fee_action:
        return result_with_versions(project_id, token, last) if with_versions else private_json(prior)

    vat_rate = data.vat_rate
    override = prior.get("vat_override", bool(
        "vat_rate" in prior and prior.get("rules", {}).get("vat_rate") is not None
        and Decimal(prior["vat_rate"]) != Decimal(prior["rules"]["vat_rate"])
    ))
    if vat_rate is None and "vat_rate" in prior and (not recalculate or override):
        vat_rate = Decimal(prior["vat_rate"])
    rule_values = None
    try:
        if lot_sheet:
            snapshot = apply_lot_sheet(prior, lot_sheet, calculation, build_lot_plan(prior, calculation, token))
        elif correction:
            lots = prior.get("lots", [])
            plan = build_lot_plan(prior, calculation, token) if correction.target == "lot" else None
            if plan and plan.conflict:
                raise UnresolvedAllocation(plan.conflict)
            if plan:
                prior = prior | {
                    "lots": [lot.model_dump(mode="json") for lot in plan.lots],
                    "lot_plan": plan.model_dump(mode="json", exclude={"lots"}),
                }
                lots = prior["lots"]
            use_fallback = (correction.target == "lot" and not lots) or (
                correction.target != "lot" and lots
                and all(Decimal(lot["amount_ht"]) == 0 for lot in lots)
            )
            fallback = lot_rules(prior, token) if use_fallback else []
            snapshot = apply_correction(prior, correction, calculation.area_m2, calculation.work_type, fallback)
        elif recalculate_works:
            manual = None if data.use_grid or recalculate else data.manual_price
            if manual is None and not (data.use_grid or recalculate) and prior.get("source") == "manual":
                manual = Decimal(prior.get("source_unit_price", prior["price_per_m2_ht"]))
            if last is None or recalculate:
                rule_values, rule_source, revision = load_rule_values(token)
                rule_version = {"source": rule_source, "revision": revision}
            else:
                rule_values = pinned_rules(prior, token)
                rule_source = prior["rule_source"]
                rule_version = prior.get("rule_version")
            effective_rules = Rules.model_validate(rule_values)
            references = load_cost_references(token) if manual is None else []
            snapshot = initial_estimate(
                criteria, effective_rules, references, rule_source, manual, vat_rate,
            ).model_dump(mode="json")
            snapshot["rules"] |= {key: rule_values.get(key, []) for key in ("fees", "lot_fallback")}
            if rule_version:
                snapshot["rule_version"] = rule_version
            if recalculate:
                snapshot["correction"] = recalculate.model_dump(mode="json") | {"target": "rules", "comment": ""}
        else:
            assert vat_rate is not None
            budget = Decimal(prior["budget_ht"])
            lots = [Lot.model_validate(lot) for lot in prior.get("lots", [])]
            snapshot = prior | {"vat_rate": str(vat_rate)} | work_vat(budget, vat_rate, lots)
            snapshot.pop("correction", None)

        existing = ArchitectFees.model_validate(prior["fees"]) if prior.get("fees") else None
        settings = data.fee_settings or (existing.settings if existing else None)
        budget = Decimal(snapshot["budget_ht"])
        confirmed_budget = existing.budget_at_confirmation if existing and data.fee_settings is None else None
        if data.fee_decision:
            if (
                settings is None or settings.mode != "manual" or confirmed_budget == budget
                or data.fee_decision.budget_ht != budget
            ):
                raise HTTPException(409, {"code": "fee_budget_changed", "message": "Le budget a changé. Actualisez le résultat."})
            if data.fee_decision.choice == "automatic":
                settings = FeeSettings(mission=settings.mission, mode="grid")
            confirmed_budget = None
        if settings is not None:
            if existing is not None and not recalculate:
                bands, source = existing.grid, existing.source
            else:
                fee_rules = rule_values if rule_values is not None else pinned_rules(prior, token)
                source = snapshot["rule_source"]
                bands = [FeeBand.model_validate(band) for band in fee_rules.get("fees", [])]
            snapshot["fees"] = calculate_fees(
                settings, calculation.area_m2, budget, Decimal(snapshot["vat_rate"]), bands, source, confirmed_budget,
            ).model_dump(mode="json")
        snapshot["vat_override"] = data.vat_rate is not None or override
    except UnresolvedAllocation as exc:
        raise HTTPException(409, {"code": "lot_allocation", "message": str(exc)}) from exc
    except CorrectionTooLarge as exc:
        raise HTTPException(422, "Le budget total dépasse le montant autorisé") from exc
    except LookupError as exc:
        raise HTTPException(422, "Ce lot n’est plus disponible") from exc
    except MissingTariff as exc:
        raise HTTPException(409, {"code": "tariff_missing", "message": "Aucun tarif pour ces critères."}) from exc
    except (ValidationError, ValueError) as exc:
        raise HTTPException(503, "Règles ou références de calcul invalides") from exc

    stored = save_version(project_id, identity.user_id, criteria, snapshot, last["id"] if last else None)
    if not stored:
        raise HTTPException(409, {"code": "draft_changed", "message": "Le brouillon a changé. Relancez le calcul."})
    if with_versions:
        saved_filter = {"result->correction->>request_id": f"eq.{edit.request_id}"} if edit else {}
        saved = estimate_versions(project_id, token, order="id.desc", limit=1, **saved_filter)
        if not saved:
            raise HTTPException(503, "Version enregistrée indisponible")
        row = saved[0]
        return result_with_versions(project_id, token, row)
    return private_json(snapshot)


@app.post("/api/estimates/calculate", response_model=EstimateOutput)
def calculate(data: EstimateInput):
    ht = (data.area_m2 * data.price_per_m2_ht).quantize(CENT, rounding=ROUND_HALF_UP)
    vat = (ht * data.vat_rate).quantize(CENT, rounding=ROUND_HALF_UP)
    return EstimateOutput(budget_ht=ht, vat=vat, budget_ttc=ht + vat)
