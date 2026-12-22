"use client";

import { useState, type FormEvent } from "react";

type Mission = "design" | "consultation" | "full";
type FeeMode = "grid" | "rate" | "manual";
export type FeeSettings = { mission: Mission; mode: FeeMode; rate?: string; amount_ht?: string };
export type Fees = {
  settings: FeeSettings;
  amount_ht: string | null;
  vat: string | null;
  amount_ttc: string | null;
  effective_rate: string | null;
  proposed_rate: string;
  decision_required: boolean;
};

export const missionNames = {
  design: "Conception seule",
  consultation: "Conception et consultation des entreprises",
  full: "Mission complète avec suivi de chantier",
};
export const feeModeNames = { grid: "Grille", rate: "Taux personnalisé", manual: "Forfait" };

export function ArchitectFeesForm({ fees, busy, onSave, onDirty, onCancel }: {
  fees?: Fees; busy: boolean; onSave: (settings: FeeSettings) => void; onDirty: () => void; onCancel?: () => void;
}) {
  const [mission, setMission] = useState<Mission | "">(fees?.settings.mission ?? "");
  const [mode, setMode] = useState<FeeMode>(fees?.settings.mode ?? "grid");
  const [rate, setRate] = useState(fees?.settings.rate
    ? (Number(fees.settings.rate) * 100).toFixed(4).replace(/\.?0+$/, "") : "");
  const [amount, setAmount] = useState(fees?.settings.amount_ht ?? "");

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mission) return;
    if (mode === "rate") {
      onSave({ mission, mode, rate: (Number(rate) / 100).toFixed(6) });
    } else if (mode === "manual") {
      onSave({ mission, mode, amount_ht: amount });
    } else {
      onSave({ mission, mode });
    }
  }

  return <form className="estimate-options fee-options" method="post" onSubmit={submit}>
    <fieldset disabled={busy}>
      <label>Mission
        <select value={mission} onChange={(e) => { setMission(e.target.value as Mission | ""); onDirty(); }} required>
          <option value="">Choisir une mission</option>
          {Object.entries(missionNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      {mission && <>
        <label>Mode de calcul
          <select value={mode} onChange={(e) => { setMode(e.target.value as FeeMode); onDirty(); }}>
            {Object.entries(feeModeNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select>
        </label>
        {mode === "rate" && <label>Taux d’honoraires (%)
          <input type="number" min="0" max="100" step="0.0001" inputMode="decimal" required
            value={rate} onChange={(e) => { setRate(e.target.value); onDirty(); }} />
        </label>}
        {mode === "manual" && <label>Forfait d’honoraires HT (€)
          <input type="number" min="0" step="0.01" inputMode="decimal" required
            value={amount} onChange={(e) => { setAmount(e.target.value); onDirty(); }} />
        </label>}
      </>}
      <div className="fee-form-actions">
        <button disabled={busy || !mission} type="submit">{fees ? "Actualiser les honoraires" : "Calculer les honoraires"}</button>
        {onCancel && <button className="secondary" disabled={busy} type="button" onClick={onCancel}>Annuler</button>}
      </div>
    </fieldset>
  </form>;
}
