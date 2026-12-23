"""Deterministic, decimal-only calculations for the provisional estimate."""
import re
import unicodedata
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, Field, model_validator

WorkType = Literal["refresh", "partial_renovation", "full_renovation", "heavy_restructuring"]
FinishLevel = Literal["economy", "standard", "premium"]
Condition = Literal["good", "fair", "poor"]
Rate = Annotated[Decimal, Field(ge=0, le=1, max_digits=7, decimal_places=6)]
Area = Annotated[Decimal, Field(gt=0, max_digits=10, decimal_places=2)]
Price = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2)]
ONE = Decimal(1)
ZERO = Decimal(0)
CENT = Decimal("0.01")


def cents(value: Decimal) -> Decimal:
    return value.quantize(CENT, rounding=ROUND_HALF_UP)


class Criteria(BaseModel):
    area_m2: Area
    address: str
    work_type: WorkType
    finish_level: FinishLevel
    initial_condition: Condition


class GridPrice(BaseModel):
    work_type: WorkType
    finish_level: FinishLevel
    initial_condition: Condition
    price: Price


class SimilarityWeights(BaseModel):
    work_type: Rate
    finish_level: Rate
    area: Rate
    initial_condition: Rate
    location: Rate

    @model_validator(mode="after")
    def verify_total(self):
        if sum(self.model_dump().values()) != ONE:
            raise ValueError("Similarity weights must sum to 1")
        return self


class Rules(BaseModel):
    prices: list[GridPrice]
    vat_rate: Rate
    grid_weight: Rate
    weights: SimilarityWeights
    minimum_score: Rate
    reference_limit: int = Field(ge=1, le=5)


class ReferenceCosts(BaseModel):
    final_ht: Price | None = None
    quotes_ht: Price | None = None
    retained_ht: Price | None = None


class Reference(ReferenceCosts):
    id: str
    name: str
    completed_on: date | None = None
    area_m2: Area | None = None
    work_type: WorkType | None = None
    finish_level: FinishLevel | None = None
    initial_condition: Condition | None = None
    municipality: str | None = None
    department: str | None = None
    region: str | None = None
    lot_costs: dict[str, ReferenceCosts] = Field(default_factory=dict)


class Comparable(BaseModel):
    id: str
    name: str
    date: date | None
    source: Literal["final", "quotes", "retained"]
    cost_ht: Decimal
    area_m2: Decimal
    price_per_m2_ht: Decimal
    score: Decimal
    missing: list[str]
    combined_sources: list[Literal["final", "quotes", "retained"]] | None = None


class InitialEstimate(BaseModel):
    price_per_m2_ht: Decimal
    budget_ht: Decimal
    vat: Decimal
    vat_rate: Decimal
    budget_ttc: Decimal
    source: Literal["grid", "mixed", "manual"]
    rule_source: Literal["default", "personal"]
    grid_price: Decimal | None
    grid_weight: Decimal
    comparable_price: Decimal | None
    comparable_weight: Decimal
    comparables: list[Comparable]
    rules: Rules


class MissingTariff(ValueError):
    pass


REGION_DEPARTMENTS = {
    "ile-de-france": "75 77 78 91 92 93 94 95",
    "auvergne-rhone-alpes": "01 03 07 15 26 38 42 43 63 69 73 74",
    "bourgogne-franche-comte": "21 25 39 58 70 71 89 90",
    "bretagne": "22 29 35 56",
    "centre-val de loire": "18 28 36 37 41 45",
    "corse": "20 2a 2b",
    "grand est": "08 10 51 52 54 55 57 67 68 88",
    "hauts-de-france": "02 59 60 62 80",
    "normandie": "14 27 50 61 76",
    "nouvelle-aquitaine": "16 17 19 23 24 33 40 47 64 79 86 87",
    "occitanie": "09 11 12 30 31 32 34 46 48 65 66 81 82",
    "pays de la loire": "44 49 53 72 85",
    "provence-alpes-cote d'azur": "04 05 06 13 83 84",
    "guadeloupe": "971", "martinique": "972", "guyane": "973", "la reunion": "974", "mayotte": "976",
}
REGIONS = {
    department: region for region, departments in REGION_DEPARTMENTS.items()
    for department in departments.split()
}


def normalise(value: str | None) -> str:
    value = unicodedata.normalize("NFKD", value or "")
    text = "".join(ch for ch in value if not unicodedata.combining(ch)).casefold()
    return " ".join(text.replace("’", "'").split())


def project_location(address: str) -> tuple[str, str, str]:
    match = re.search(r"\b(\d{5})\s+([^,\n]+)", address)
    if not match:
        return "", "", ""
    postal_code, municipality = match.groups()
    department = postal_code[:3] if postal_code.startswith(("97", "98")) else postal_code[:2]
    region = REGIONS.get(department, "")
    if department == "20":
        # The postal prefix alone does not distinguish the two Corsican departments.
        department = ""
    return normalise(municipality), department, region


def comparable_for(
    criteria: Criteria, row: Reference, weights: SimilarityWeights, location: tuple[str, str, str],
) -> Comparable | None:
    if row.area_m2 is None:
        return None
    source = next((
        (name, value) for name, value in
        (("final", row.final_ht), ("quotes", row.quotes_ht), ("retained", row.retained_ht))
        if value is not None
    ), None)
    if source is None:
        return None
    municipality, department, region = location
    ref_location = tuple(normalise(value) for value in (row.municipality, row.department, row.region))
    same_place = bool(municipality and municipality == ref_location[0] and department
                      and department == ref_location[1])
    location_score = (
        ONE if same_place else
        Decimal("0.7") if department and department == ref_location[1] else
        Decimal("0.4") if region and region == ref_location[2] else ZERO
    )
    ratio = min(criteria.area_m2, row.area_m2) / max(criteria.area_m2, row.area_m2)
    score = (
        weights.work_type * (criteria.work_type == row.work_type)
        + weights.finish_level * (criteria.finish_level == row.finish_level)
        + weights.initial_condition * (criteria.initial_condition == row.initial_condition)
        + weights.area * ratio + weights.location * location_score
    )
    missing = [key for key in ("work_type", "finish_level", "initial_condition") if getattr(row, key) is None]
    if not any(location) or not any(ref_location):
        missing.append("location")
    return Comparable(
        id=row.id, name=row.name, date=row.completed_on, source=source[0], cost_ht=source[1],
        area_m2=row.area_m2, price_per_m2_ht=source[1] / row.area_m2, score=score, missing=missing,
    )


def initial_estimate(
    criteria: Criteria, rules: Rules, references: list[Reference],
    rule_source: Literal["default", "personal"], manual_price: Decimal | None = None,
    vat_rate: Decimal | None = None,
) -> InitialEstimate:
    grid = next((
        tariff.price for tariff in rules.prices if (
            tariff.work_type, tariff.finish_level, tariff.initial_condition
        ) == (criteria.work_type, criteria.finish_level, criteria.initial_condition)
    ), None)
    if grid is None and manual_price is None:
        raise MissingTariff
    location = project_location(criteria.address)
    comparables = []
    if manual_price is None:
        scored = (comparable_for(criteria, row, rules.weights, location) for row in references)
        comparables = sorted(
            (row for row in scored if row and row.score > ZERO and row.score >= rules.minimum_score),
            key=lambda row: (-row.score, row.id),
        )[:rules.reference_limit]
    comparable_price = (
        sum(row.price_per_m2_ht * row.score for row in comparables) / sum(row.score for row in comparables)
        if comparables else None
    )
    grid_weight = ZERO if manual_price is not None else rules.grid_weight if comparables else ONE
    comparable_weight = ONE - grid_weight if comparables else ZERO
    if manual_price is not None:
        price = cents(manual_price)
    else:
        assert grid is not None
        price = cents(grid * grid_weight + (comparable_price or ZERO) * comparable_weight)
    ht = cents(criteria.area_m2 * price)
    rate = rules.vat_rate if vat_rate is None else vat_rate
    vat = cents(ht * rate)
    return InitialEstimate(
        price_per_m2_ht=price, budget_ht=ht, vat=vat, vat_rate=rate, budget_ttc=ht + vat,
        source="manual" if manual_price is not None else "mixed" if comparables else "grid",
        rule_source=rule_source, grid_price=grid,
        comparable_price=cents(comparable_price) if comparable_price is not None else None,
        grid_weight=grid_weight, comparable_weight=comparable_weight,
        comparables=[row.model_copy(update={"price_per_m2_ht": cents(row.price_per_m2_ht)}) for row in comparables],
        rules=rules,
    )
