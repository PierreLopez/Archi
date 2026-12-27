"use client";

import { useState, type FormEvent } from "react";

type Mission = "design" | "consultation" | "full" | "sketch" | "permit" | "project";
type FeeMode = "grid" | "rate" | "manual" | "atelier";
type Atelier = { full_rate?: string | null; permit_share?: string; pool?: boolean; terrace?: boolean };
export type FeeSettings = { mission: Mission; mode: FeeMode; rate?: string; amount_ht?: string; atelier?: Atelier | null };
export type Fees = {
  settings: FeeSettings;
  amount_ht: string | null;
  vat: string | null;
  amount_ttc: string | null;
  effective_rate: string | null;
  proposed_rate: string;
  decision_required: boolean;
  atelier_breakdown?: { full_rate: string; full_amount_ht: string; mission_share: string; mission_amount_ht: string; supplements_ht: string } | null;
};

export const missionNames = {
  design: "Conception seule",
  consultation: "Conception et consultation des entreprises",
  full: "Mission complète avec suivi de chantier",
};
export const atelierMissions = {
  full: "Mission complète", sketch: "Esquisse et avant-projet", permit: "Jusqu’au permis", project: "Jusqu’au projet détaillé (PRO)",
};
export const feeModeNames = { atelier: "Grille atelier", grid: "Grille", rate: "Taux personnalisé", manual: "Forfait" };
const percentageValue = (value: string) => (Number(value) * 100).toFixed(4).replace(/\.?0+$/, "");
const rateValue = (value: string) => (Number(value) / 100).toFixed(6);

export function ArchitectFeesForm({ fees, busy, onSave, onDirty, onCancel }: {
  fees: Fees; busy: boolean; onSave: (settings: FeeSettings) => void; onDirty: () => void; onCancel?: () => void;
}) {
  const { mission } = fees.settings;
  const [mode, setMode] = useState<FeeMode>(fees.settings.mode);
  const [rate, setRate] = useState(fees.settings.rate
    ? (Number(fees.settings.rate) * 100).toFixed(4).replace(/\.?0+$/, "") : "");
  const [amount, setAmount] = useState(fees.settings.amount_ht ?? "");
  const [fullRate, setFullRate] = useState(fees.settings.atelier?.full_rate != null ? percentageValue(fees.settings.atelier.full_rate) : "");
  const [permitShare, setPermitShare] = useState(percentageValue(fees.settings.atelier?.permit_share ?? "0.30"));

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const atelier = fees.settings.atelier ?? undefined;
    if (mode === "rate") {
      onSave({ mission, mode, rate: rateValue(rate), atelier });
    } else if (mode === "manual") {
      onSave({ mission, mode, amount_ht: amount, atelier });
    } else if (mode === "atelier") {
      onSave({ mission: mission in atelierMissions ? mission : "full", mode, atelier: {
        ...atelier, full_rate: fullRate === "" ? null : rateValue(fullRate), permit_share: rateValue(permitShare),
      } });
    } else {
      onSave({ mission: mission in missionNames ? mission : "full", mode });
    }
  }

  return <form className="estimate-options fee-options" method="post" onSubmit={submit}>
    <fieldset disabled={busy}>
      <label>Mode de calcul
        <select className="archi-select" value={mode} onChange={(e) => { setMode(e.target.value as FeeMode); onDirty(); }}>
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
      {mode === "atelier" && <>
        <label>Taux de la mission complète (%)
          <input type="number" min="0" max="100" step="0.0001" inputMode="decimal" placeholder="Taux proposé"
            value={fullRate} onChange={event => { setFullRate(event.target.value); onDirty(); }} />
        </label>
        <label>Part de la mission jusqu’au permis (%)
          <input type="number" min="0" max="100" step="0.0001" inputMode="decimal" required
            value={permitShare} onChange={event => { setPermitShare(event.target.value); onDirty(); }} />
        </label>
      </>}
      <div className="fee-form-actions">
        <button type="submit">Enregistrer les honoraires</button>
        {onCancel && <button className="secondary" type="button" onClick={onCancel}>Annuler</button>}
      </div>
    </fieldset>
  </form>;
}
