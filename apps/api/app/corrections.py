"""Versioned adjustments of the retained work budget."""
from decimal import ROUND_DOWN, Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .estimation import CENT, Price, Rate, WorkType, cents
from .fees import Budget


class LotRule(BaseModel):
    key: str
    name: str
    weights: dict[WorkType, Rate]


class LotItem(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    id: UUID
    name: str = Field(min_length=1, max_length=120)
    quantity: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    unit: str = Field(default="", max_length=16)
    unit_price_ht: Price
    vat_rate: Rate | None = None

    def amount_ht(self) -> Decimal:
        return cents(self.quantity * self.unit_price_ht)


class Lot(BaseModel):
    key: str = Field(min_length=1, max_length=80)
    name: str = Field(min_length=1, max_length=120)
    amount_ht: Budget
    mode: Literal["total", "items"] = "total"
    items: list[LotItem] = Field(default_factory=list, max_length=100)
    vat_rate: Rate | None = None
    prorate_item_vat: bool = False

    def set_total(self, amount: Decimal):
        if amount != self.amount_ht:
            if self.mode == "items":
                self.prorate_item_vat = any(item.vat_rate is not None for item in self.items)
            self.amount_ht = amount
            self.mode = "total"


class CorrectionTooLarge(ValueError):
    pass


class Correction(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    request_id: UUID
    base_version_id: int = Field(gt=0)
    target: Literal["budget", "unit_price", "lot"]
    amount_ht: Budget
    lot_key: str | None = Field(default=None, min_length=1, max_length=80)
    comment: str = Field(default="", max_length=1000)

    @model_validator(mode="after")
    def check_target(self):
        if (self.lot_key is not None) != (self.target == "lot"):
            raise ValueError("A lot is required only for a lot adjustment")
        if self.target == "unit_price" and self.amount_ht > Decimal("999999999999.99"):
            raise ValueError("Unit price exceeds the supported range")
        return self


def distribute(budget: Decimal, weights: list[Decimal]) -> list[Decimal]:
    if not weights:
        return []
    total = sum(weights)
    if not total:
        raise ValueError("No distribution weights")
    shares = [budget * weight / total for weight in weights]
    amounts = [cents(share) for share in shares]
    # In a very small budget, rounding several rows up can exceed any one row.
    largest = max(range(len(weights)), key=weights.__getitem__)
    remainder = budget - sum(amounts)
    if amounts[largest] + remainder < 0:
        amounts = [share.quantize(CENT, rounding=ROUND_DOWN) for share in shares]
        remainder = budget - sum(amounts)
    amounts[largest] += remainder
    return amounts


def split_lots(budget: Decimal, work_type: WorkType, rules: list[LotRule]) -> list[Lot]:
    weights = [rule.weights[work_type] for rule in rules]
    if not weights:
        return []
    return [Lot(key=rule.key, name=rule.name, amount_ht=amount)
            for rule, amount in zip(rules, distribute(budget, weights), strict=True)]


def apply_correction(
    prior: dict, correction: Correction, area: Decimal, work_type: WorkType, rules: list[LotRule],
) -> dict:
    lots = [Lot.model_validate(lot) for lot in prior.get("lots", [])]
    budget = Decimal(prior["budget_ht"])
    rule = "global"
    if correction.target == "lot":
        if not lots:
            lots = split_lots(budget, work_type, rules)
            rule = "fallback"
        else:
            rule = "lot_sum"
        for lot in lots:
            if lot.key == correction.lot_key:
                lot.set_total(correction.amount_ht)
                break
        else:
            raise LookupError("Lot introuvable")
        budget = sum((lot.amount_ht for lot in lots), Decimal(0))
    else:
        budget = correction.amount_ht if correction.target == "budget" else cents(correction.amount_ht * area)
        if lots:
            weights = [lot.amount_ht for lot in lots]
            rule = "proportional"
            if not sum(weights):
                fallback = {item.key: item.weights[work_type] for item in rules}
                weights = [fallback.get(lot.key, Decimal(0)) for lot in lots]
                rule = "fallback"
                if not sum(weights):
                    weights = [Decimal(1)] * len(lots)
                    rule = "equal"
            for lot, amount in zip(lots, distribute(budget, weights), strict=True):
                lot.set_total(amount)
    return adjusted_budget(prior, lots, budget, area) | {
        "correction": correction.model_dump(mode="json") | {"allocation": rule},
        "allocation_weights": [item.model_dump(mode="json") for item in rules] if rules else prior.get("allocation_weights", []),
    }


def lot_vat_bases(lot: Lot, default_rate: Decimal):
    lot_rate = lot.vat_rate if lot.vat_rate is not None else default_rate
    if lot.mode == "items" or lot.prorate_item_vat:
        bases = [item.amount_ht() for item in lot.items]
        if sum(bases):
            if lot.mode == "total":
                bases = distribute(lot.amount_ht, bases)
            return [(item.vat_rate if item.vat_rate is not None else lot_rate, base)
                    for item, base in zip(lot.items, bases, strict=True)]
    return [(lot_rate, lot.amount_ht)]


def work_vat(budget: Decimal, default_rate: Decimal, lots: list[Lot]) -> dict:
    bases: dict[Decimal, Decimal] = {}
    accounted = Decimal(0)
    for lot in lots:
        for rate, amount in lot_vat_bases(lot, default_rate):
            bases[rate] = bases.get(rate, Decimal(0)) + amount
            accounted += amount
    if accounted != budget or not bases:
        bases[default_rate] = bases.get(default_rate, Decimal(0)) + budget - accounted
    # Round once for each rate. Inherited rates group with explicit rates of the same value.
    lines = [(rate, base, cents(base * rate)) for rate, base in sorted(bases.items()) if base or not budget]
    vat = sum((tax for _, _, tax in lines), Decimal("0.00"))
    return {
        "vat": str(vat), "budget_ttc": str(cents(budget) + vat),
        "vat_breakdown": [
            {"rate": str(rate), "base_ht": str(cents(base)), "vat": str(tax)} for rate, base, tax in lines
        ],
    }


def adjusted_budget(prior: dict, lots: list[Lot], budget: Decimal, area: Decimal) -> dict:
    if budget >= Decimal("1e22"):
        raise CorrectionTooLarge("Budget exceeds the supported range")
    return prior | {
        "budget_ht": str(cents(budget)),
        "price_per_m2_ht": str(cents(budget / area)),
        **work_vat(budget, Decimal(prior["vat_rate"]), lots),
        "lots": [lot.model_dump(mode="json") for lot in lots],
        "source_unit_price": prior.get("source_unit_price", prior["price_per_m2_ht"]),
        "adjusted": True,
    }
