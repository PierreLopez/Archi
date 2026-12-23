"use client";

import { useState, type FormEvent } from "react";

type Lot = { key: string; name: string; amount_ht: string };
export type Version = {
  id: string; created_at: string; budget_ht: string; price_per_m2_ht: string;
  source: "grid" | "mixed" | "manual"; comment: string;
  target: "budget" | "unit_price" | "lot" | "lots" | "rules" | "restore" | null;
};
export type Correction = {
  request_id: string; base_version_id: string; target: "budget" | "unit_price" | "lot";
  amount_ht: string; comment: string; lot_key?: string;
};

const dateFR = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" });
const titles = { budget: "Budget travaux", unit_price: "Prix au m²", lot: "Montant d’un lot", lots: "Lots détaillés", rules: "Recalcul des règles", restore: "Restauration" };

export function CorrectionForm({ version, lots, disabled, onChange, onSave, onCancel }: {
  version: Version; lots: Lot[]; disabled: boolean; onChange: () => void;
  onSave: (correction: Correction) => void; onCancel: () => void;
}) {
  const [target, setTarget] = useState("budget");
  const [input, setInput] = useState<string>();
  const [comment, setComment] = useState("");
  const lot = lots.find(item => target === `lot:${item.key}`);
  const unit = target === "unit_price";
  const missingLot = target.startsWith("lot:") && !lot;
  const displayedAmount = input ?? (lot?.amount_ht ?? (unit ? version.price_per_m2_ht : version.budget_ht));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (missingLot) return;
    onSave({
      request_id: crypto.randomUUID(), base_version_id: version.id,
      target: lot ? "lot" : unit ? "unit_price" : "budget",
      amount_ht: displayedAmount, lot_key: lot?.key, comment,
    });
  }

  return <form className="estimate-options" onSubmit={submit}>
    <fieldset className="correction-fields" disabled={disabled}>
      <label>Montant à modifier
        <select className="archi-select" value={target} onChange={(event) => {
          setTarget(event.target.value); setInput(undefined); onChange();
        }}>
          <option value="budget">Budget travaux</option>
          <option value="unit_price">Prix au m²</option>
          {lots.length > 0 && <optgroup label="Lots">
            {lots.map(item => <option key={item.key} value={`lot:${item.key}`}>{item.name}</option>)}
          </optgroup>}
        </select>
      </label>
      {missingLot && <p role="alert">Ce lot a changé. Choisissez un montant à modifier.</p>}
      <label>{unit ? "Prix retenu (€/m² HT)" : "Montant retenu (€ HT)"}
        <input type="number" inputMode="decimal" step="0.01" min="0"
          max={unit ? "999999999999.99" : "9999999999999999999999.99"} required
          value={displayedAmount} onChange={(event) => { setInput(event.target.value); onChange(); }} />
      </label>
      <label>Motif de la correction <small className="fee-hint">Facultatif</small>
        <textarea value={comment} maxLength={1000} rows={2} placeholder="Ex. devis reçu après la visite"
          onChange={(event) => { setComment(event.target.value); onChange(); }} />
      </label>
      <div className="fee-form-actions">
        <button type="submit" disabled={missingLot}>Enregistrer la version</button>
        <button type="button" className="secondary" onClick={onCancel}>Annuler</button>
      </div>
    </fieldset>
  </form>;
}

export function CorrectionHistory({ projectId, current, amount }: {
  projectId: string; current: string; amount: (value: string) => string;
}) {
  const [versions, setVersions] = useState<Version[]>();
  const [before, setBefore] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function load(cursor?: string) {
    setBusy(true);
    setError(false);
    try {
      const query = cursor ? `?before=${encodeURIComponent(cursor)}` : "";
      const response = await fetch(`/api/projects/${projectId}/estimate-versions${query}`);
      if (!response.ok) throw new Error("Historique indisponible");
      const data: { versions: Version[]; before: string | null } = await response.json();
      setVersions(previous => cursor ? [...(previous ?? []), ...data.versions] : data.versions);
      setBefore(data.before ?? undefined);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return <details className="estimate-sources" onToggle={(event) => {
    if (event.currentTarget.open && !versions && !busy && !error) void load();
  }}>
    <summary>Historique des corrections</summary>
    {busy && <p role="status">Chargement…</p>}
    {error && <p role="alert">Historique indisponible.</p>}
    {versions?.length === 0 && <p>Aucune correction enregistrée.</p>}
    {versions && versions.length > 0 && <ol className="correction-history">
      {versions.map(version => <li key={version.id}>
        <div><strong>{amount(version.budget_ht)} HT</strong> · {version.target && titles[version.target]}</div>
        <small><time dateTime={version.created_at}>{dateFR.format(new Date(version.created_at))}</time>
          {version.id === current && " · Version courante"}</small>
        {version.comment && <p>{version.comment}</p>}
      </li>)}
    </ol>}
    {error && <button className="secondary" type="button" disabled={busy} onClick={() => { void load(before); }}>Réessayer l’historique</button>}
    {before && !error && <button className="secondary" type="button" disabled={busy}
      onClick={() => { void load(before); }}>Versions précédentes</button>}
  </details>;
}
