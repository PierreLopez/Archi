"""Read the summary of a PRO estimate or a DET financial workbook."""
from collections import Counter
from decimal import Decimal, InvalidOperation
import re
from typing import Literal
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile

from defusedxml.common import DefusedXmlException
from openpyxl.utils import get_column_letter
from openpyxl.utils.exceptions import InvalidFileException
from pydantic import BaseModel, Field, ValidationError

from .estimation import cents, normalise
from .lot_catalogue import LOT_NAMES
from .reference_import import ImportFormatError, ReferenceInput, open_reference_workbook


ALIASES = {
    "demol fondations gros œuvre facades": "shell",
    "charpente couverture zinguerie ouvrages bois ext": "roofing",
    "platrerie isolation": "partitions",
    "cvc plomberie": "building_services",
    "volets roulants": "automation",
    "chapes carrelage": "flooring",
    "carrelage chapes": "flooring",
    "parquet bois agencement cuisine": "joinery",
    "sablage": "surface_cleaning",
}


def label(value: object) -> str:
    if not isinstance(value, str):
        return ""
    return re.sub(r"[^\w]+", " ", normalise(value).replace("_", " ")).strip()


LOT_KEYS = {label(name): key for key, name in LOT_NAMES.items()} | ALIASES


class MarketRow(BaseModel):
    line: int
    label: str
    source: str
    amount_ht: Decimal | None
    suggestion: str | None
    warning: str | None
    ambiguous_code: bool = False


class WorkbookPreview(BaseModel):
    profile: Literal["det", "pro"]
    sheet: str
    name: str
    area_m2: Decimal | None = None
    area_source: str | None = None
    approved_ttc: Decimal | None = None
    approved_source: str | None = None
    rows: list[MarketRow] = Field(default_factory=list)


def money(value: object) -> Decimal | None:
    # Only use stored numeric cells. An empty cache, error or foreign text is not a price.
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)):
        return None
    try:
        number = Decimal(str(value))
        return cents(number) if number.is_finite() and 0 <= number < Decimal("1e12") else None
    except InvalidOperation:
        return None


def market_rows(cells, start: int, names: list[str], sheet: str) -> list[MarketRow]:
    code_col = names.index("lot")
    name_col = names.index("designation")
    company_col = names.index("entreprises") if "entreprises" in names else None
    market_col = names.index("marches signes")
    currencies = [label(cell) for cell in cells[start + 1]]
    next_group = next((index for index in range(market_col + 1, len(names)) if names[index]), len(names))
    acceptable = next((index for index in range(market_col, min(next_group, market_col + 3))
                       if currencies[index] == "ht"), None)
    if acceptable is None:
        return []
    candidates = []
    for index, row in enumerate(cells[start + 2:], start + 3):
        name = row[name_col]
        code = str(row[code_col])
        if label(name) in {"total", "totaux", "total general"}:
            break
        if not isinstance(name, str) or not re.fullmatch(r"\d{1,4}(?:[.,]\d+)?", code.strip()):
            continue
        amount = money(row[acceptable])
        if amount == 0 and company_col is not None and label(row[company_col]) in {"", "a definir", "a confirmer"}:
            amount = None
        warning = "Montant HT absent ou non vérifiable" if amount is None else None
        suggestion = LOT_KEYS.get(label(name)) if amount is not None else None
        candidates.append((code, MarketRow(
            line=index, label=name.strip()[:160], source=f"{sheet}!{get_column_letter(acceptable + 1)}{index}",
            amount_ht=amount, suggestion=suggestion, warning=warning,
        )))
    counts = Counter(code for code, _ in candidates)
    suggestions = Counter(row.suggestion for _, row in candidates if row.suggestion is not None)
    for code, row in candidates:
        if row.amount_ht is None:
            continue
        if counts[code] > 1:
            row.ambiguous_code = True
            row.warning = "Numéro de lot répété. Vérifiez le marché et associez ou ignorez la ligne."
        elif row.suggestion is not None and suggestions[row.suggestion] > 1:
            row.warning = "Plusieurs lignes correspondent au même lot Archi."
        elif row.suggestion is None:
            row.warning = "Association à vérifier"
    return [row for _, row in candidates]


def inspect_workbook(data: bytes) -> WorkbookPreview | None:
    try:
        book = open_reference_workbook(data, data_only=True)
        try:
            if not book.worksheets:
                return None
            named = [sheet for sheet in book if label(sheet.title) in {"recapitulatif", "synthese"}]
            for sheet in (named or book.worksheets[:1])[:8]:
                cells = list(sheet.iter_rows(max_row=200, max_col=30, values_only=True))
                for index, row in enumerate(cells[:25]):
                    names = [label(cell) for cell in row]
                    if not {"lot", "designation"}.issubset(names):
                        continue
                    title = next((cell.strip() for header in cells[:index] for cell in header
                                  if isinstance(cell, str) and cell.strip()), "Chantier importé")[:160]
                    det = "marches signes" in names
                    pro = any("ttc" in name for name in names) and any(
                        "estimation" in label(cell) for header in cells[:index] for cell in header
                    )
                    if not det and not pro:
                        continue
                    result = WorkbookPreview(profile="det" if det else "pro", name=title, sheet=sheet.title)
                    if det:
                        result.rows = market_rows(cells, index, names, sheet.title)
                    for row_index, values in enumerate(cells, 1):
                        for col, value in enumerate(values):
                            tag = label(value)
                            if tag not in {"m2 travaux", "m² travaux", "surface travaux m2", "surface m2"} and not (
                                "budget travaux valide" in tag and "ttc" in tag
                            ):
                                continue
                            number = next(((pos, v) for pos, part in enumerate(values[col + 1:], col + 2)
                                           if (v := money(part)) is not None), None)
                            if number is None:
                                continue
                            pos, amount = number
                            source = f"{sheet.title}!{get_column_letter(pos)}{row_index}"
                            if "budget" in tag:
                                result.approved_ttc, result.approved_source = amount, source
                            elif 0 < amount < Decimal("1e8"):
                                result.area_m2, result.area_source = amount, source
                    return result
        finally:
            book.close()
    except (BadZipFile, InvalidFileException, ParseError, DefusedXmlException, KeyError, IndexError, ValueError, OSError) as exc:
        if isinstance(exc, ImportFormatError):
            raise
        raise ImportFormatError("Le classeur Excel est illisible.") from exc
    return None


def workbook_reference(preview: WorkbookPreview, assignments: list[str]) -> ReferenceInput:
    assignments_by_line: dict[int, str] = {}
    for assignment in assignments:
        line, _, key = assignment.partition(":")
        if not line.isascii() or not line.isdecimal() or len(line) > 3 or (key not in LOT_NAMES and key != "skip"):
            raise ImportFormatError("Association de lot invalide.")
        if int(line) in assignments_by_line:
            raise ImportFormatError("Associez chaque ligne une seule fois.")
        assignments_by_line[int(line)] = key
    candidates = {row.line: row for row in preview.rows if row.amount_ht is not None}
    if set(candidates) != set(assignments_by_line):
        raise ImportFormatError("Associez ou ignorez chaque ligne chiffrée avant d’importer.")
    costs = {}
    for line, key in assignments_by_line.items():
        if key == "skip":
            continue
        if key in costs:
            raise ImportFormatError("Associez une seule ligne par lot. Vérifiez les montants dans le classeur.")
        costs[key] = {"quotes_ht": candidates[line].amount_ht}
    try:
        return ReferenceInput.model_validate({"name": preview.name, "area_m2": preview.area_m2, "lot_costs": costs})
    except ValidationError as exc:
        raise ImportFormatError("Le nom ou les valeurs de référence du classeur ne sont pas valides.") from exc
