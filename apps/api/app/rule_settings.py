"""Validation of complete, versioned rules used to calculate estimates."""
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .corrections import LotRule
from .estimation import Price, Rules, WorkType
from .fees import FeeBand

WORK_TYPES: tuple[WorkType, ...] = ("refresh", "partial_renovation", "full_renovation", "heavy_restructuring")


class EstimationRules(Rules):
    model_config = ConfigDict(extra="forbid")
    fees: list[FeeBand] = Field(min_length=1, max_length=20)
    lot_fallback: list[LotRule] = Field(min_length=1, max_length=60)

    @model_validator(mode="after")
    def verify_tables(self):
        combinations = {(row.work_type, row.finish_level, row.initial_condition) for row in self.prices}
        if len(self.prices) > 36 or len(combinations) != len(self.prices):
            raise ValueError("Chaque combinaison tarifaire ne peut apparaître qu’une fois.")
        self.prices.sort(key=lambda row: (row.work_type, row.finish_level, row.initial_condition))
        thresholds = [band.min_area_m2 for band in self.fees]
        if thresholds[0] != 0 or thresholds != sorted(set(thresholds)):
            raise ValueError("Les seuils d’honoraires commencent à 0 m² et sont strictement croissants.")
        if len({lot.key for lot in self.lot_fallback}) != len(self.lot_fallback):
            raise ValueError("Chaque lot ne peut apparaître qu’une fois.")
        for lot in self.lot_fallback:
            if len(lot.key) not in range(1, 81) or len(lot.name.strip()) not in range(1, 121):
                raise ValueError("Chaque lot doit avoir un nom et un identifiant valides.")
            if set(lot.weights) != set(WORK_TYPES):
                raise ValueError("Renseignez les pourcentages de chaque type de travaux.")
        for work in WORK_TYPES:
            if sum(lot.weights[work] for lot in self.lot_fallback) != Decimal(1):
                raise ValueError("La répartition des lots doit totaliser 100 % pour chaque type de travaux.")
        return self


class SaveRules(BaseModel):
    model_config = ConfigDict(extra="forbid")
    base_revision: int = Field(ge=0, le=2147483647)
    rules: EstimationRules


class Recalculate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    base_version_id: int = Field(gt=0)


class PromoteTariff(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version_id: int = Field(gt=0)
    price: Price
