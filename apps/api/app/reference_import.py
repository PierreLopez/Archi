"""Parse the Archi CSV and Excel reference templates with per-line validation."""
import csv
import json
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from io import BytesIO, StringIO
from typing import Annotated, Literal
from uuid import NAMESPACE_URL, uuid5
from xml.etree.ElementTree import ParseError
from zipfile import BadZipFile, ZipFile

from defusedxml.common import DefusedXmlException
from openpyxl import load_workbook
from openpyxl.utils.exceptions import InvalidFileException
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from pydantic_core import PydanticCustomError

from .lot_catalogue import LEGACY_LOT_NAMES, LOT_NAMES
from .estimation import Area, Condition, FinishLevel, Price, ReferenceCosts, WorkType, normalise

MAX_IMPORT_BYTES = 3 * 1024 * 1024
MAX_IMPORT_ROWS = 250
ALL_LOT_NAMES = LOT_NAMES | LEGACY_LOT_NAMES
COLUMNS = {
    "nom": "name", "date": "completed_on", "surface_m2": "area_m2", "commune": "municipality",
    "departement": "department", "region": "region", "travaux": "work_type", "gamme": "finish_level",
    "etat_initial": "initial_condition", "budget_initial_ht": "initial_ht", "budget_retenu_ht": "retained_ht",
    "devis_ht": "quotes_ht", "cout_final_ht": "final_ht",
}
LOT_COLUMNS = {f"{lot}_{column}": (lot, field) for lot in ALL_LOT_NAMES for column, field in COLUMNS.items()
               if field in {"retained_ht", "quotes_ht", "final_ht"}}
FIELD_COLUMNS = {field: column for column, field in COLUMNS.items()}
FIELD_COLUMNS.update({f"lot_costs.{lot}.{field}": column for column, (lot, field) in LOT_COLUMNS.items()})
ALIASES = {
    "work_type": {
        "rafraichissement": "refresh", "renovation partielle": "partial_renovation",
        "renovation complete": "full_renovation", "restructuration lourde": "heavy_restructuring",
    },
    "finish_level": {"economique": "economy", "standard": "standard", "premium": "premium"},
    "initial_condition": {"bon": "good", "moyen": "fair", "degrade": "poor"},
}
NUMERIC_FIELDS = {"area_m2", "initial_ht", "retained_ht", "quotes_ht", "final_ht"}
Location = Annotated[str, Field(max_length=120)]


class ReferenceInput(ReferenceCosts):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=160)
    completed_on: date | None = None
    area_m2: Area | None = None
    work_type: WorkType | None = None
    finish_level: FinishLevel | None = None
    initial_condition: Condition | None = None
    municipality: Location | None = None
    department: Location | None = None
    region: Location | None = None
    initial_ht: Price | None = None
    lot_costs: dict[str, ReferenceCosts] = Field(default_factory=dict, max_length=len(ALL_LOT_NAMES))

    @field_validator("lot_costs")
    @classmethod
    def validate_lots(cls, value):
        if not value.keys() <= ALL_LOT_NAMES.keys():
            raise ValueError("Lot inconnu")
        return {key: costs for key, costs in value.items() if any(
            amount is not None for amount in costs.model_dump().values()
        )}

    @field_validator("name", "municipality", "department", "region")
    @classmethod
    def validate_text(cls, value):
        if value is not None:
            try:
                value.encode("utf-8")
            except UnicodeEncodeError as exc:
                raise PydanticCustomError("invalid_character", "Caractère non accepté") from exc
            if "\x00" in value:
                raise PydanticCustomError("invalid_character", "Caractère non accepté")
        return value

    @field_validator("municipality", "department", "region")
    @classmethod
    def empty_location(cls, value):
        return value or None

    @field_validator("department")
    @classmethod
    def normalize_department(cls, value):
        if value and value.isascii() and value.isdigit() and len(value) < 2:
            return value.zfill(2)
        return value.upper() if value else value


class ImportFormatError(ValueError):
    pass


@dataclass(frozen=True)
class ReferenceRow:
    line: int
    reference: ReferenceInput


def reference_record(reference: ReferenceInput, user_id: str) -> dict:
    def encode(value):
        if isinstance(value, Decimal):
            return format(value.normalize(), "f") if value else "0"
        return value.isoformat()

    values = json.dumps(reference.model_dump(), default=encode, sort_keys=True, ensure_ascii=False)
    reference_id = uuid5(NAMESPACE_URL, f"archi:reference:{user_id}:{values}")
    return {"id": str(reference_id), **json.loads(values)}


def csv_template() -> str:
    output = StringIO()
    csv.writer(output, delimiter=";").writerow([*COLUMNS, *(column for column, (lot, _) in LOT_COLUMNS.items() if lot in LOT_NAMES)])
    return "\ufeff" + output.getvalue()


def read_csv(data: bytes):
    stream = StringIO(data.decode("utf-8-sig"), newline="")
    sample = stream.readline()
    stream.seek(0)
    delimiter = ";" if sample.count(";") >= sample.count(",") else ","
    rows = csv.reader(stream, delimiter=delimiter, strict=True)
    while True:
        line = rows.line_num + 1
        try:
            yield line, next(rows), False
        except StopIteration:
            return
        except csv.Error as exc:
            raise ImportFormatError(f"CSV illisible à la ligne {line}. Vérifiez les séparateurs et les guillemets.") from exc


def open_reference_workbook(data: bytes, *, data_only: bool):
    with ZipFile(BytesIO(data)) as archive:
        parts = archive.infolist()
        if len(parts) > 200 or sum(part.file_size for part in parts) > 16 * 1024 * 1024:
            raise ImportFormatError("Le classeur Excel est trop volumineux une fois décompressé.")
    return load_workbook(BytesIO(data), read_only=True, keep_links=False, data_only=data_only)


def read_xlsx(data: bytes):
    book = open_reference_workbook(data, data_only=False)
    try:
        if not book.worksheets:
            raise ImportFormatError("Le classeur ne contient aucune feuille.")
        sheet = book.worksheets[0]
        sheet.reset_dimensions()
        # Inspect actual cells so data outside the template is reported even on sparse sheets.
        for line, cells in enumerate(sheet.iter_rows(), 1):
            values = [cell.value for cell in cells]
            while values and values[-1] is None:
                values.pop()
            yield line, values, any(cell.data_type == "f" for cell in cells)
    finally:
        book.close()


def cell_value(field: str, value):
    if isinstance(value, str):
        value = value.strip()
        if not value:
            return None
    if isinstance(value, bool):
        return value
    if field in NUMERIC_FIELDS and isinstance(value, str):
        return value.replace(" ", "").replace("\u00a0", "").replace("\u202f", "").replace(",", ".")
    if field in ALIASES and isinstance(value, str):
        return ALIASES[field].get(normalise(value), value.lower())
    if field == "completed_on":
        if isinstance(value, datetime):
            return value.date()
        if isinstance(value, str) and "/" in value:
            try:
                return datetime.strptime(value, "%d/%m/%Y").date()
            except ValueError:
                return value
    if field == "department" and isinstance(value, int):
        return str(value)
    return value


def line_error(line: int, issue: dict) -> dict:
    field = ".".join(str(item) for item in issue["loc"])
    cause = {
        "missing": "valeur requise", "string_type": "texte attendu", "string_too_short": "valeur requise",
        "string_too_long": "texte trop long", "decimal_parsing": "nombre attendu",
        "decimal_type": "nombre attendu", "greater_than": "nombre strictement positif attendu",
        "greater_than_equal": "montant positif ou nul attendu", "literal_error": "choix inconnu",
        "decimal_max_places": "deux décimales au maximum", "decimal_max_digits": "nombre trop grand",
        "decimal_whole_digits": "nombre trop grand", "invalid_character": "caractère non accepté",
    }.get(issue["type"], "date attendue (AAAA-MM-JJ ou JJ/MM/AAAA)" if field == "completed_on" else "valeur invalide")
    return {"line": line, "column": FIELD_COLUMNS.get(field, field), "message": cause}


def parse_reference_file(data: bytes, format: Literal["csv", "xlsx"]) -> tuple[list[ReferenceRow], list[dict]]:
    references = []
    errors = []
    try:
        rows = read_csv(data) if format == "csv" else read_xlsx(data)
        try:
            first = next(rows, None)
            headers = [str(value or "").strip().lower() for value in first[1]] if first else []
            if not headers or "nom" not in headers or (first and first[2]):
                raise ImportFormatError("La première ligne doit contenir les en-têtes du modèle, dont « nom ».")
            if len(headers) != len(set(headers)):
                raise ImportFormatError("La première ligne contient des colonnes en double.")
            unknown = [header for header in headers if header not in COLUMNS and header not in LOT_COLUMNS]
            if unknown:
                raise ImportFormatError(f"Colonne inconnue en première ligne : {unknown[0][:80] or '(vide)'}.")
            total = 0
            for line, values, formula in rows:
                if line > MAX_IMPORT_ROWS * 4:
                    raise ImportFormatError("Trop de lignes vides ou de données avant la fin du fichier.")
                if not any(value is not None and str(value).strip() for value in values):
                    continue
                total += 1
                if total > MAX_IMPORT_ROWS:
                    raise ImportFormatError(f"Le fichier dépasse la limite de {MAX_IMPORT_ROWS} lignes de données.")
                if formula or any(value is not None and str(value).strip() for value in values[len(headers):]):
                    errors.append({"line": line, "column": "", "message": "Formule non acceptée ou cellule hors du modèle."})
                    continue
                data_row: dict = {}
                lots: dict = {}
                for header, value in zip(headers, values):
                    if header in COLUMNS:
                        field = COLUMNS[header]
                        data_row[field] = cell_value(field, value)
                    else:
                        lot, field = LOT_COLUMNS[header]
                        lots.setdefault(lot, {})[field] = cell_value(field, value)
                try:
                    reference = ReferenceInput.model_validate(data_row | {"lot_costs": lots})
                    references.append(ReferenceRow(line, reference))
                except ValidationError as exc:
                    errors.extend(line_error(line, issue) for issue in exc.errors())
        finally:
            rows.close()
    except UnicodeDecodeError as exc:
        raise ImportFormatError("Enregistrez le CSV en UTF-8 ou utilisez un classeur .xlsx.") from exc
    except (BadZipFile, InvalidFileException, ParseError, DefusedXmlException, KeyError, IndexError, ValueError, OSError) as exc:
        if isinstance(exc, ImportFormatError):
            raise
        raise ImportFormatError("Fichier illisible. Utilisez le modèle CSV ou un classeur Excel .xlsx.") from exc
    return references, errors
