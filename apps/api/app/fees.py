"""Architect fee calculation and explicit treatment of a retained manual fee."""
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .estimation import Price, Rate, WorkType, cents

Mission = Literal["design", "consultation", "full", "sketch", "permit", "project"]
Budget = Annotated[Decimal, Field(ge=0, max_digits=24, decimal_places=2)]
ATELIER_MISSIONS = {"sketch", "permit", "project", "full"}


class FeeBand(BaseModel):
    min_area_m2: Decimal = Field(ge=0, max_digits=10, decimal_places=2)
    design: Rate
    consultation: Rate
    full: Rate


class AtelierTerms(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_rate: Rate | None = None
    permit_share: Rate = Decimal("0.30")
    pool: bool = False
    terrace: bool = False


class FeeSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mission: Mission
    mode: Literal["grid", "rate", "manual", "atelier"]
    rate: Rate | None = None
    amount_ht: Price | None = None
    atelier: AtelierTerms | None = None

    @model_validator(mode="after")
    def check_mode(self):
        if (self.rate is not None) != (self.mode == "rate"):
            raise ValueError("A rate is required only with a custom rate")
        if (self.amount_ht is not None) != (self.mode == "manual"):
            raise ValueError("An amount is required only with a manual fee")
        if self.mode == "atelier" or self.atelier is not None:
            if self.mission not in ATELIER_MISSIONS or self.mode == "grid":
                raise ValueError("Choose a mission from the atelier grid")
        elif self.mission not in {"design", "consultation", "full"}:
            raise ValueError("Choose a mission from the surface grid")
        return self


class FeeDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    choice: Literal["keep", "automatic"]
    budget_ht: Budget


class AtelierBreakdown(BaseModel):
    full_amount_ht: Decimal
    mission_share: Decimal
    mission_amount_ht: Decimal
    supplements_ht: Decimal


class ArchitectFees(BaseModel):
    settings: FeeSettings
    source: Literal["default", "personal"]
    grid: list[FeeBand]
    budget_at_confirmation: Decimal
    proposed_rate: Decimal
    effective_rate: Decimal | None
    amount_ht: Decimal | None
    vat: Decimal | None
    amount_ttc: Decimal | None
    decision_required: bool
    atelier_breakdown: AtelierBreakdown | None = None


def calculate_fees(
    settings: FeeSettings, area: Decimal, budget_ht: Decimal, vat_rate: Decimal,
    grid: list[FeeBand], source: Literal["default", "personal"],
    previous_budget: Decimal | None = None,
    *, work_type: WorkType | None = None,
) -> ArchitectFees:
    thresholds = {band.min_area_m2: band for band in grid}
    if not grid or Decimal(0) not in thresholds or len(thresholds) != len(grid):
        raise ValueError("Fee bands must have distinct thresholds and start at zero")
    band = thresholds[max(threshold for threshold in thresholds if threshold <= area)]
    studio = settings.atelier
    breakdown = None
    if settings.mode == "atelier" or studio is not None:
        studio = studio or AtelierTerms()
        base_rate = studio.full_rate
        if base_rate is None:
            base_rate = Decimal("0.12") if work_type == "heavy_restructuring" else Decimal("0.11")
        studio = studio.model_copy(update={"full_rate": base_rate})
        settings = settings.model_copy(update={"atelier": studio})
        share = {"sketch": Decimal("0.20"), "permit": studio.permit_share,
                 "project": Decimal("0.60"), "full": Decimal(1)}[settings.mission]
        proposed = base_rate * share
        if settings.mode == "atelier":
            allowance = (5000 if studio.pool else 0) + (1000 if studio.terrace else 0)
            supplements = cents(allowance * share) if settings.mission in {"project", "full"} else Decimal("0.00")
            breakdown = AtelierBreakdown(
                full_amount_ht=cents(budget_ht * base_rate), mission_share=share,
                mission_amount_ht=cents(budget_ht * proposed), supplements_ht=supplements,
            )
    else:
        proposed = getattr(band, settings.mission)
    if settings.mode == "manual":
        assert settings.amount_ht is not None
        confirmed = budget_ht if previous_budget is None else previous_budget
        if confirmed != budget_ht:
            return ArchitectFees(
                settings=settings, source=source, grid=grid, budget_at_confirmation=confirmed,
                proposed_rate=proposed, effective_rate=None, amount_ht=None, vat=None, amount_ttc=None,
                decision_required=True,
            )
        amount = cents(settings.amount_ht)
        rate = amount / budget_ht if budget_ht else None
    elif breakdown is not None:
        confirmed = budget_ht
        amount = breakdown.mission_amount_ht + breakdown.supplements_ht
        rate = amount / budget_ht if budget_ht else None
    else:
        confirmed = budget_ht
        rate = settings.rate if settings.mode == "rate" else proposed
        assert rate is not None
        amount = cents(budget_ht * rate)
    vat = cents(amount * vat_rate)
    return ArchitectFees(
        settings=settings, source=source, grid=grid, budget_at_confirmation=confirmed,
        proposed_rate=proposed, effective_rate=rate, amount_ht=amount, vat=vat,
        amount_ttc=amount + vat, decision_required=False,
        atelier_breakdown=breakdown,
    )
