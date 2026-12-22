import os
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, HTTPException, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field

app = FastAPI(title="Archi API", version="0.1.0")
bearer = HTTPBearer(auto_error=False)
CENT = Decimal("0.01")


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


def supabase_request(method: str, path: str, token: str | None = None, **kwargs):
    root = os.getenv("SUPABASE_URL")
    key = os.getenv("SUPABASE_PUBLISHABLE_KEY")
    if not root or not key:
        raise HTTPException(503, "Supabase indisponible")
    headers = {"apikey": key}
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


@app.post("/api/auth/sign-in")
def sign_in(data: SignIn, outgoing: Response):
    outgoing.headers["Cache-Control"] = "no-store"
    response = supabase_request(
        "POST", "/auth/v1/token?grant_type=password", json=data.model_dump()
    )
    if response.status_code in (400, 401, 403):
        raise HTTPException(401, "Identifiants invalides")
    if response.status_code == 429:
        raise HTTPException(429, "Trop de tentatives")
    if not response.is_success:
        raise HTTPException(503, "Connexion indisponible")
    return {"access_token": response.json()["access_token"]}


def require_user(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
    if credentials is None:
        raise HTTPException(401, "Connexion requise")
    token = credentials.credentials
    response = supabase_request("GET", "/auth/v1/user", token)
    if response.status_code in (400, 401, 403):
        raise HTTPException(401, "Session invalide")
    if not response.is_success:
        raise HTTPException(503, "Vérification indisponible")
    return token


@app.get("/api/projects")
def projects(token: Annotated[str, Depends(require_user)], outgoing: Response):
    outgoing.headers["Cache-Control"] = "private, no-store"
    response = supabase_request(
        "GET", "/rest/v1/projects", token,
        params={"select": "id,name,area_m2", "order": "created_at.desc", "limit": 100},
    )
    if not response.is_success:
        raise HTTPException(503, "Projets indisponibles")
    return response.json()


@app.post("/api/estimates/calculate", response_model=EstimateOutput)
def calculate(data: EstimateInput):
    ht = (data.area_m2 * data.price_per_m2_ht).quantize(CENT, rounding=ROUND_HALF_UP)
    vat = (ht * data.vat_rate).quantize(CENT, rounding=ROUND_HALF_UP)
    return EstimateOutput(budget_ht=ht, vat=vat, budget_ttc=ht + vat)
