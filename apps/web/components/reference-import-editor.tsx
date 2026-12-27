"use client";

import { useState } from "react";
import { conditions, finishLevels, workTypes } from "./work-criteria";

type Costs = { retained_ht?: string | null; quotes_ht?: string | null; final_ht?: string | null };
export type ImportReference = Costs & {
  name: string; completed_on?: string | null; area_m2?: string | null;
  municipality?: string | null; department?: string | null; region?: string | null;
  work_type?: string | null; finish_level?: string | null; initial_condition?: string | null;
  initial_ht?: string | null; lot_costs: Record<string, Costs>;
};

const textFields = [
  ["name", "Nom du chantier", "text"], ["area_m2", "Surface (m²)", "number"],
  ["completed_on", "Date du chantier", "date"], ["municipality", "Commune", "text"],
  ["department", "Département", "text"], ["region", "Région", "text"],
  ["initial_ht", "Budget initial HT (€)", "number"], ["retained_ht", "Budget retenu HT (€)", "number"],
  ["quotes_ht", "Devis artisans HT (€)", "number"], ["final_ht", "Coût final HT (€)", "number"],
] as const;
const choices = [
  ["work_type", "Type de travaux", workTypes], ["finish_level", "Gamme", finishLevels],
  ["initial_condition", "État initial", conditions],
] as const;
const costFields = [["retained_ht", "Budget retenu"], ["quotes_ht", "Devis artisans"], ["final_ht", "Coût final"]] as const;

export function ImportReferenceEditor({ value, lotNames, onChange, disabled }: {
  value: ImportReference; lotNames: Record<string, string>;
  onChange: (patch: Partial<ImportReference>) => void; disabled: boolean;
}) {
  const [lot, setLot] = useState("");
  const [opened, setOpened] = useState(false);
  return <details className="estimate-sources import-reference-editor" onToggle={event => {
    if (event.currentTarget.open) setOpened(true);
  }}>
    <summary>Compléter ou modifier ce chantier</summary>
    {opened && <fieldset className="reference-fieldset" disabled={disabled}>
      <div className="reference-fields">
        {textFields.map(([key, label, type]) => <label key={key}>{label}
          <input type={type} value={value[key] ?? ""} required={key === "name"}
            maxLength={type === "text" ? (key === "name" ? 160 : 120) : undefined}
            min={type === "number" ? (key === "area_m2" ? "0.01" : "0") : undefined}
            max={type === "number" ? (key === "area_m2" ? "99999999.99" : "999999999999.99") : undefined}
            step={type === "number" ? "0.01" : undefined}
            onChange={event => onChange(key === "name" ? { name: event.target.value } : { [key]: event.target.value || null })} />
        </label>)}
        {choices.map(([key, label, options]) => <label key={key}>{label}
          <select className="archi-select" value={value[key] ?? ""}
            onChange={event => onChange({ [key]: event.target.value || null })}>
            <option value="">Non renseigné</option>
            {options.map(([id, name]) => <option value={id} key={id}>{name}</option>)}
          </select>
        </label>)}
      </div>
      <details className="estimate-sources">
        <summary>Coûts par lot</summary>
        {Object.entries(value.lot_costs).map(([key, costs]) => <div className="reference-lot" key={key}>
          <strong>{lotNames[key] ?? key}</strong>
          <div className="reference-fields">{costFields.map(([field, label]) => <label key={field}>{label} HT (€)
            <input type="number" min="0" max="999999999999.99" step="0.01" value={costs[field] ?? ""}
              onChange={event => onChange({ lot_costs: { ...value.lot_costs,
                [key]: { ...costs, [field]: event.target.value || null } } })} />
          </label>)}</div>
          <button type="button" className="secondary" onClick={() => onChange({
            lot_costs: Object.fromEntries(Object.entries(value.lot_costs).filter(([id]) => id !== key)),
          })}>Retirer le lot</button>
        </div>)}
        <div className="add-lot">
          <label>Lot<select className="archi-select" value={lot} onChange={event => setLot(event.target.value)}>
            <option value="">Sélectionner un lot</option>
            {Object.entries(lotNames).filter(([key]) => !(key in value.lot_costs)).map(([key, name]) =>
              <option key={key} value={key}>{name}</option>)}
          </select></label>
          <button type="button" className="secondary" disabled={!lot} onClick={() => {
            onChange({ lot_costs: { ...value.lot_costs, [lot]: { retained_ht: null, quotes_ht: null, final_ht: null } } });
            setLot("");
          }}>Ajouter le lot</button>
        </div>
      </details>
    </fieldset>}
  </details>;
}
