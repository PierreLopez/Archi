"""Architect fee calculation and explicit treatment of a retained manual fee."""
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .estimation import Price, Rate, cents

Mission = Literal["design", "consultation", "full"]
Budget = Annotated[Decimal, Field(ge=0, max_digits=24, decimal_places=2)]


class FeeBand(BaseModel):
    min_area_m2: Decimal = Field(ge=0, max_digits=10, decimal_places=2)
    design: Rate
    consultation: Rate
    full: Rate


class FeeSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mission: Mission
    mode: Literal["grid", "rate", "manual"]
    rate: Rate | None = None
    amount_ht: Price | None = None

    @model_validator(mode="after")
    def check_mode(self):
        if (self.rate is not None) != (self.mode == "rate"):
            raise ValueError("A rate is required only with a custom rate")
        if (self.amount_ht is not None) != (self.mode == "manual"):
            raise ValueError("An amount is required only with a manual fee")
        return self


class FeeDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    choice: Literal["keep", "automatic"]
    budget_ht: Budget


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


def calculate_fees(
    settings: FeeSettings, area: Decimal, budget_ht: Decimal, vat_rate: Decimal,
    grid: list[FeeBand], source: Literal["default", "personal"],
    previous_budget: Decimal | None = None,
) -> ArchitectFees:
    thresholds = {band.min_area_m2: band for band in grid}
    if not grid or Decimal(0) not in thresholds or len(thresholds) != len(grid):
        raise ValueError("Fee bands must have distinct thresholds and start at zero")
    band = thresholds[max(threshold for threshold in thresholds if threshold <= area)]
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
    )
