"""Initial allocation and detailed corrections of the work lots."""
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .corrections import Lot, LotRule, adjusted_budget, distribute
from .estimation import Comparable, Criteria, Reference, Rules, SimilarityWeights, ZERO, cents, comparable_for, project_location

from .lot_catalogue import MERGED_LOT_KEYS

AllocationConflict = Literal["references_exceed_budget", "no_residual_weight"]


class LotPlan(BaseModel):
    lots: list[Lot]
    references: dict[str, list[Comparable]]
    weights: list[LotRule]
    similarity: SimilarityWeights
    minimum_score: Decimal
    reference_limit: int
    conflict: AllocationConflict | None = None


class LotSheet(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    request_id: UUID
    base_version_id: int = Field(gt=0)
    lots: list[Lot] = Field(max_length=60)
    comment: str = Field(default="", max_length=1000)

    @model_validator(mode="after")
    def check_lots(self):
        if len({lot.key for lot in self.lots}) != len(self.lots):
            raise ValueError("Duplicate work lots")
        for lot in self.lots:
            if not lot.name.strip():
                raise ValueError("Lot name is required")
            if lot.mode == "items" and not lot.items:
                raise ValueError("Detailed lots require at least one item")
            if len({item.id for item in lot.items}) != len(lot.items):
                raise ValueError("Duplicate lot items")
        return self


def lot_comparable(criteria: Criteria, reference: Reference, key: str, rules: Rules, location: tuple[str, str, str]):
    current = reference.lot_costs.get(key)
    if current and any(value is not None for value in current.model_dump().values()):
        return comparable_for(criteria, reference.model_copy(update=current.model_dump()), rules.weights, location)
    if key not in MERGED_LOT_KEYS:
        return None

    # A legacy subset does not price the entire combined lot. Reuse an old
    # reference only if it contains a usable cost for both component lots.
    parts = []
    for legacy_key in MERGED_LOT_KEYS[key]:
        costs = reference.lot_costs.get(legacy_key)
        if costs is None:
            return None
        comparable = comparable_for(criteria, reference.model_copy(update=costs.model_dump()), rules.weights, location)
        if comparable is None:
            return None
        parts.append(comparable)

    amounts = sum(part.cost_ht for part in parts)
    source_order = ("final", "quotes", "retained")
    sources = sorted({part.source for part in parts}, key=source_order.index)
    return parts[0].model_copy(update={
        "cost_ht": amounts, "price_per_m2_ht": amounts / parts[0].area_m2,
        "source": sources[-1], "combined_sources": sources if len(sources) > 1 else None,
    })


def propose_lots(
    criteria: Criteria, budget: Decimal, weights: list[LotRule], rules: Rules, references: list[Reference],
) -> LotPlan:
    location = project_location(criteria.address)
    amounts = {}
    sources = {}
    for rule in weights:
        costs = (
            lot_comparable(criteria, ref, rule.key, rules, location) for ref in references
        )
        selected = sorted(
            (row for row in costs if row and row.score > ZERO and row.score >= rules.minimum_score),
            key=lambda row: (-row.score, row.id),
        )[:rules.reference_limit]
        if selected:
            price = sum(row.price_per_m2_ht * row.score for row in selected) / sum(row.score for row in selected)
            amounts[rule.key] = cents(price * criteria.area_m2)
            sources[rule.key] = selected
    remainder = budget - sum(amounts.values())
    residual = [rule for rule in weights if rule.key not in amounts]
    residual_weights = [rule.weights[criteria.work_type] for rule in residual]
    conflict = None
    if remainder < 0:
        conflict = "references_exceed_budget"
    elif remainder > 0 and not sum(residual_weights):
        conflict = "no_residual_weight"
    elif remainder > 0:
        amounts.update(zip((rule.key for rule in residual), distribute(remainder, residual_weights), strict=True))
    return LotPlan(
        lots=[Lot(key=rule.key, name=rule.name, amount_ht=amounts.get(rule.key, ZERO)) for rule in weights],
        weights=weights, references=sources, similarity=rules.weights, minimum_score=rules.minimum_score,
        reference_limit=rules.reference_limit, conflict=conflict,
    )


def apply_lot_sheet(prior: dict, sheet: LotSheet, criteria: Criteria, plan: LotPlan | None) -> dict:
    lots = []
    previous_items = {lot["key"]: lot.get("items", []) for lot in prior.get("lots", [])}
    for lot in sheet.lots:
        if lot.mode == "items":
            amount = sum((cents(item.quantity * item.unit_price_ht) for item in lot.items), ZERO)
            items = lot.items
        else:
            amount = lot.amount_ht
            items = previous_items.get(lot.key, [])
        lots.append(Lot.model_validate(lot.model_dump() | {
            "name": lot.name.strip(), "amount_ht": cents(amount), "items": items,
        }))
    if plan and plan.conflict:
        suggested = {lot.key: lot.amount_ht for lot in plan.lots}
        if suggested == {lot.key: lot.amount_ht for lot in lots}:
            raise UnresolvedAllocation(plan.conflict)
    budget = sum((lot.amount_ht for lot in lots), ZERO)
    snapshot = adjusted_budget(prior, lots, budget, criteria.area_m2) | {
        "correction": {
            "request_id": str(sheet.request_id), "base_version_id": sheet.base_version_id,
            "target": "lots", "comment": sheet.comment, "allocation": "lot_sum",
        },
        "lot_plan_initialized": True,
    }
    if plan:
        snapshot["lot_plan"] = plan.model_dump(mode="json", exclude={"lots"})
    return snapshot


class UnresolvedAllocation(ValueError):
    pass
