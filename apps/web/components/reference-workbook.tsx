"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatEstimateAmount as euros } from "./estimate-amount";

type MarketRow = {
  line: number; label: string; source: string; amount_ht: string | null;
  suggestion: string | null; warning: string | null; ambiguous_code: boolean;
};
export type WorkbookPreview = {
  workbook: {
    profile: "det" | "pro"; sheet: string; name: string; area_m2: string | null; area_source: string | null;
    approved_ttc: string | null; approved_source: string | null; rows: MarketRow[];
  };
  file_check: string;
  profile_account: string | null;
  lot_names: Record<string, string>;
};
export type WorkbookConfirmation = { assignments: string[]; remember: () => void };

const profiles = { det: "Suivi financier (DET)", pro: "Estimation (PRO)" };
const sourceLabel = (label: string) => label.trim().toLocaleLowerCase("fr");

function loadMappings(key: string | null): Record<string, unknown> {
  try {
    const value = key ? localStorage.getItem(key) : null;
    const profile: unknown = value ? JSON.parse(value) : null;
    return profile && typeof profile === "object" && !Array.isArray(profile) ? profile as Record<string, unknown> : {};
  } catch { return {}; }
}

export function ReferenceWorkbook({ result, busy, onConfirm }: {
  result: WorkbookPreview; busy: boolean; onConfirm: (confirmation: WorkbookConfirmation) => void;
}) {
  const { workbook, lot_names: lots } = result;
  const lotKeys = Object.keys(lots);
  const storageKey = result.profile_account ? `archi:import:${result.profile_account}:${workbook.profile}` : null;
  const [matches, setMatches] = useState<Record<number, string>>(() => {
    const saved = loadMappings(storageKey);
    return Object.fromEntries(workbook.rows.filter(row => row.amount_ht != null).map(row => {
      const preferred = saved[sourceLabel(row.label)];
      const remembered = !row.ambiguous_code && typeof preferred === "string" && Object.keys(lots).includes(preferred);
      return [row.line, remembered ? preferred : row.warning ? "" : row.suggestion ?? ""];
    }));
  });
  const [remember, setRemember] = useState(false);
  const [metadataOnly, setMetadataOnly] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const assigned = Object.values(matches).filter(value => value && value !== "skip");
  const repeated = new Set(assigned).size !== assigned.length;
  const missing = Object.values(matches).filter(value => !value).length;
  const confirmed = missing === 0 && !repeated && (assigned.length > 0 || metadataOnly);

  useEffect(() => { heading.current?.focus(); }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed || busy) return;
    onConfirm({ assignments: Object.entries(matches).map(([line, key]) => `${line}:${key}`), remember: () => {
      if (!remember || !storageKey) return;
      const next = Object.fromEntries(workbook.rows.flatMap(row => {
        const key = matches[row.line];
        return key && key !== "skip" && !row.ambiguous_code ? [[sourceLabel(row.label), key]] : [];
      }));
      try { localStorage.setItem(storageKey, JSON.stringify({ ...loadMappings(storageKey), ...next })); } catch {
        // The confirmed import is independent of browser storage availability.
      }
    } });
  }

  return <section aria-labelledby="workbook-preview-title" className="workbook-preview">
    <h2 id="workbook-preview-title" ref={heading} tabIndex={-1}>Vérifier le classeur</h2>
    <div className="import-preview-card">
      <div className="import-preview-heading">
        <div><h3>{workbook.name}</h3><span>{profiles[workbook.profile]} · {workbook.sheet}</span></div>
        <span className="import-preview-state" data-state={!assigned.length || missing ? "partial" : "ready"}>
          {missing ? `${missing} ${missing === 1 ? "association à vérifier" : "associations à vérifier"}`
            : assigned.length ? `${assigned.length} ${assigned.length === 1 ? "lot associé" : "lots associés"}` : "Montants HT à compléter"}
        </span>
      </div>
      {workbook.area_m2 && <p className="fee-hint">{new Intl.NumberFormat("fr-FR").format(Number(workbook.area_m2))} m² · {workbook.area_source}</p>}
      {workbook.approved_ttc && <p>Budget validé TTC · <strong>{euros(workbook.approved_ttc)}</strong> · {workbook.approved_source}</p>}
    </div>
    <form className="workbook-mappings" onSubmit={submit}>
      {workbook.rows.length > 0 && <ul className="import-preview-list">
        {workbook.rows.map(row => <li className="import-preview-card workbook-mapping" key={row.line}>
          <div>
            <strong>{row.label}</strong>
            <p className="fee-hint">{row.source}{row.amount_ht != null && ` · Marché signé HT ${euros(row.amount_ht)}`}</p>
            {row.warning && <p className="fee-hint">{row.warning}</p>}
          </div>
          {row.amount_ht != null && <label>Lot Archi
            <select className="archi-select" aria-label={`Lot Archi · ${row.label} · ligne ${row.line}`} disabled={busy}
              value={matches[row.line] ?? ""} onChange={event => setMatches({ ...matches, [row.line]: event.target.value })}>
              <option value="">Sélectionner un lot</option>
              {lotKeys.map(key => <option key={key} value={key}>{lots[key]}</option>)}
              <option value="skip">Ignorer cette ligne</option>
            </select>
          </label>}
        </li>)}
      </ul>}
      {repeated && <p role="alert">Plusieurs lignes sont associées au même lot. Gardez une seule ligne par lot.</p>}
      {assigned.length === 0 && missing === 0 && <label className="import-inclusion">
        <input type="checkbox" checked={metadataOnly} disabled={busy} onChange={event => setMetadataOnly(event.target.checked)} />
        Importer la fiche sans montant HT
      </label>}
      {storageKey && assigned.length > 0 && <label className="import-inclusion">
        <input type="checkbox" checked={remember} disabled={busy} onChange={event => setRemember(event.target.checked)} />
        Réutiliser ces associations sur ce navigateur
      </label>}
      <button type="submit" disabled={busy || !confirmed}>{busy ? "Import en cours…" : "Importer la référence"}</button>
    </form>
  </section>;
}
