"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArchitectFeesForm, feeModeNames, missionNames, type Fees, type FeeSettings } from "./architect-fees";

type Comparable = {
  id: string; name: string; date: string | null;
  source: "final" | "quotes" | "retained"; cost_ht: string;
  price_per_m2_ht: string; score: string; missing: string[];
};
type Result = {
  price_per_m2_ht: string; budget_ht: string; vat: string; vat_rate: string; budget_ttc: string;
  source: "grid" | "mixed" | "manual"; rule_source: "default" | "personal"; grid_price: string | null;
  comparable_price: string | null; grid_weight: string; comparable_weight: string; comparables: Comparable[];
  fees?: Fees;
};
type Options = {
  manual_price?: string; vat_rate?: string; use_grid?: boolean; fee_settings?: FeeSettings;
  fee_decision?: { choice: "keep" | "automatic"; budget_ht: string };
};

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const percentage = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 4 });
const dateFR = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" });
function amount(value: string) {
  const [whole, fraction = "00"] = value.split(".");
  return euros.formatToParts(BigInt(whole)).map((part) =>
    part.type === "fraction" ? fraction.padEnd(2, "0").slice(0, 2) : part.value,
  ).join("");
}
const pct = (value: string) => percentage.format(Number(value));
const sources = { final: "Coût final", quotes: "Devis artisans", retained: "Estimation retenue" };

function ComparableRows({ items }: { items: Comparable[] }) {
  return <ul className="comparable-list">
    {items.map((item) => <li key={item.id}>
      <div>
        <strong>{item.name}</strong>
        <small>{item.date ? dateFR.format(new Date(item.date + "T00:00:00Z")) : "Date inconnue"} · {sources[item.source]}</small>
        {item.missing.length > 0 && <small>Critères incomplets</small>}
      </div>
      <div className="comparable-figures">
        <strong>{amount(item.price_per_m2_ht)}/m²</strong>
        <small>Similarité {pct(item.score)}</small>
      </div>
    </li>)}
  </ul>;
}

function EstimateSources({ result }: { result: Result }) {
  const count = result.comparables.length;
  return <details className="estimate-sources">
    <summary>Sources du calcul</summary>
    {result.source === "mixed" && <div className="source-weights" aria-hidden="true">
      <span style={{ flexGrow: Number(result.grid_weight) }} />
      <span style={{ flexGrow: Number(result.comparable_weight) }} />
    </div>}
    <table className="source-table" aria-label="Pondération des sources">
      <thead><tr><th scope="col">Source</th><th scope="col">€/m² HT</th><th scope="col">Poids</th></tr></thead>
      <tbody>
        {result.source === "manual" ? (
          <tr><th scope="row">Tarif manuel</th><td>{amount(result.price_per_m2_ht)}</td><td>100 %</td></tr>
        ) : <>
          {result.grid_price !== null && <tr>
            <th scope="row">Grille {result.rule_source === "personal" ? "personnalisée" : "par défaut"}</th>
            <td>{amount(result.grid_price)}</td><td>{pct(result.grid_weight)}</td>
          </tr>}
          {result.comparable_price !== null && <tr>
            <th scope="row">Comparables</th><td>{amount(result.comparable_price)}</td>
            <td>{pct(result.comparable_weight)}</td>
          </tr>}
        </>}
      </tbody>
    </table>
    {result.source === "grid" && <p className="source-note">Aucun comparable exploitable</p>}
    {count > 0 && <details className="source-references">
      <summary>{count} {count === 1 ? "chantier retenu" : "chantiers retenus"}</summary>
      <ComparableRows items={result.comparables.slice(0, 3)} />
      {count > 3 && <details className="source-references">
        <summary>{count - 3} {count === 4 ? "autre chantier" : "autres chantiers"}</summary>
        <ComparableRows items={result.comparables.slice(3)} />
      </details>}
    </details>}
  </details>;
}

export function InitialEstimate({ projectId, login, view, onFeesReady, onBusyChange, onDirtyChange }: {
  projectId: string; login: string; view: "fees" | "summary"; onFeesReady: (ready: boolean) => void; onBusyChange: (busy: boolean) => void;
  onDirtyChange: (unsaved: boolean) => void;
}) {
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [manual, setManual] = useState(false);
  const [vat, setVat] = useState("");
  const [vatChanged, setVatChanged] = useState(false);
  const [price, setPrice] = useState("");
  const lastOptions = useRef<Options>({});
  const [workDirty, setWorkDirty] = useState(false);
  const [feeDirty, setFeeDirty] = useState(false);
  const [feeFormRevision, setFeeFormRevision] = useState(0);
  const dirty = view === "fees" && (workDirty || feeDirty || (busy && Object.keys(lastOptions.current).length > 0));

  useEffect(() => {
    onDirtyChange(dirty);
    if (!dirty) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, onDirtyChange]);

  const calculate = useCallback(async (options: Options = {}, signal?: AbortSignal) => {
    lastOptions.current = options;
    setBusy(true);
    onBusyChange(true);
    setError(undefined);
    try {
      const response = await fetch(`/api/projects/${projectId}/initial-estimate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(options),
        signal,
      });
      if (response.status === 401) {
        setError("session");
        return;
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => undefined);
        const reason = payload?.detail?.code;
        setError(reason ?? "unavailable");
        if (reason === "tariff_missing") setManual(true);
        return;
      }
      const data: Result = await response.json();
      setResult(data);
      onFeesReady(data.fees?.amount_ht != null && !data.fees.decision_required);
      if (options.fee_settings) setFeeDirty(false);
      if (!options.fee_settings && !options.fee_decision) {
        setVat((Number(data.vat_rate) * 100).toFixed(4).replace(/\.?0+$/, ""));
        setVatChanged(false);
        setWorkDirty(false);
        setPrice(data.source === "manual" ? data.price_per_m2_ht : "");
        setManual(data.source === "manual");
      }
    } catch {
      if (!signal?.aborted) setError("unavailable");
    } finally {
      if (!signal?.aborted) {
        setBusy(false);
        onBusyChange(false);
      }
    }
  }, [projectId, onFeesReady, onBusyChange]);

  useEffect(() => {
    const controller = new AbortController();
    void calculate({}, controller.signal);
    return () => controller.abort();
  }, [calculate]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (feeDirty) return;
    const options: Options = {
      vat_rate: !vatChanged || vat === "" ? undefined : (Number(vat) / 100).toFixed(6),
      manual_price: manual && price !== "" ? price : undefined,
      use_grid: !manual && result?.source === "manual",
    };
    void calculate(options);
  }

  const fees = result?.fees;
  const editingFees = view === "fees";
  const projectPath = `/projets/${projectId}`;

  return <section className="estimate-panel" aria-labelledby="estimate-title">
    <h1 id="estimate-title">{editingFees ? "Honoraires" : "Estimation du projet"}</h1>
    <p className="flow-caption">{editingFees ? "Étape 4 sur 5 · Mission et rémunération" : "Étape 5 sur 5 · Résultat provisoire"}</p>
    {busy && <p role="status">Calcul de l’estimation…</p>}
    {!result && !busy && <p>Estimation non calculée.</p>}
    {error === "criteria_missing" && <p role="alert">Complétez le type de travaux, la gamme et l’état initial dans l’étape Travaux.</p>}
    {error === "tariff_missing" && <p role="alert">Aucun tarif ne correspond à ces critères. {editingFees
      ? "Saisissez un prix au m² pour ce projet."
      : <a href={`${projectPath}/honoraires`}>Renseigner le tarif travaux</a>}</p>}
    {error === "session" && <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>}
    {(error === "fee_budget_changed" || error === "draft_changed") && <>
      <p role="alert">Le projet a changé depuis le dernier calcul. Actualisez le résultat avant de poursuivre.</p>
      <button className="secondary" type="button" onClick={() => { void calculate(); }}>Actualiser le résultat</button>
    </>}
    {error && !["criteria_missing", "tariff_missing", "session", "fee_budget_changed", "draft_changed"].includes(error) && <>
      <p role="alert">Le calcul ou son enregistrement a échoué. Les données saisies restent disponibles.</p>
      <button className="secondary" type="button" onClick={() => { void calculate(lastOptions.current); }}>Réessayer</button>
    </>}
    {result && <>
      {editingFees ? <dl className="fee-budget">
        <div><dt>Budget travaux HT</dt><dd>{amount(result.budget_ht)}</dd></div>
        <div><dt>TVA</dt><dd>{pct(result.vat_rate)}</dd></div>
      </dl> : <>
        <div className="result-banner">
          <dl className="result-main">
            <dt>Budget travaux HT</dt><dd className="estimate-total">{amount(result.budget_ht)}</dd>
          </dl>
          <dl className="result-side">
            <dt className="visually-hidden">Prix au m² HT</dt>
            <dd className="result-unit">{amount(result.price_per_m2_ht)}/m² <small>HT</small></dd>
            <dt>Honoraires HT</dt>
            <dd>
              <strong>{fees?.amount_ht != null ? amount(fees.amount_ht) : fees?.decision_required ? "À confirmer" : "À calculer"}</strong>
              {fees && !fees.decision_required && <>
                <small className="fee-hint">{missionNames[fees.settings.mission]}</small>
                <small className="fee-hint">
                  {feeModeNames[fees.settings.mode]}{fees.effective_rate !== null && ` · ${pct(fees.effective_rate)}`}
                </small>
              </>}
              <a className="fee-edit-link" href={`${projectPath}/honoraires`}>{fees
                ? fees.decision_required ? "Confirmer les honoraires" : "Modifier les honoraires"
                : "Calculer les honoraires"}</a>
            </dd>
          </dl>
        </div>
        <dl className="result-tax">
          <div><dt>TVA travaux ({pct(result.vat_rate)})</dt><dd>{amount(result.vat)}</dd></div>
          <div><dt>Budget travaux TTC</dt><dd>{amount(result.budget_ttc)}</dd></div>
          {fees?.amount_ttc != null && <div><dt>Honoraires TTC</dt><dd>{amount(fees.amount_ttc)}</dd></div>}
        </dl>
      </>}
      {editingFees && fees?.decision_required && <section className="fee-decision" aria-labelledby="fee-decision-title">
        <h3 id="fee-decision-title">Le budget travaux a changé</h3>
        <p>Conserver le forfait de {amount(fees.settings.amount_ht ?? "0")} HT ?</p>
        <div>
          <button type="button" disabled={busy} onClick={() => { void calculate({
            fee_decision: { choice: "keep", budget_ht: result.budget_ht },
          }); }}>Conserver le forfait</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => { void calculate({
            fee_decision: { choice: "automatic", budget_ht: result.budget_ht },
          }); }}>Recalculer au taux grille</button>
        </div>
      </section>}
      {editingFees && !fees?.decision_required && <section className="fee-selection" aria-label="Calcul des honoraires">
        {fees?.amount_ht != null && fees.amount_ttc != null && fees.vat != null && <dl className="fee-breakdown">
          <div><dt>Honoraires HT</dt><dd>{amount(fees.amount_ht)}</dd></div>
          <div><dt>Taux appliqué</dt><dd>{fees.effective_rate === null ? "—" : pct(fees.effective_rate)}</dd></div>
          <div><dt>TVA</dt><dd>{amount(fees.vat)}</dd></div>
          <div><dt>Honoraires TTC</dt><dd>{amount(fees.amount_ttc)}</dd></div>
        </dl>}
        <ArchitectFeesForm key={`${feeFormRevision}:${JSON.stringify(fees?.settings ?? null)}`}
          fees={fees} busy={busy} onDirty={() => setFeeDirty(true)}
          onCancel={feeDirty ? () => { setFeeDirty(false); setFeeFormRevision((value) => value + 1); } : undefined}
          onSave={(fee_settings) => { void calculate({ fee_settings }); }} />
      </section>}
      <EstimateSources result={result} />
    </>}
    {editingFees && (result || error === "tariff_missing") && <details className="estimate-sources work-price-details"
      open={error === "tariff_missing" ? true : undefined}>
      <summary>Tarif travaux et TVA</summary>
      <form className="estimate-options" method="post" onSubmit={submit}>
      <label className="inline-choice"><input type="checkbox" disabled={busy} checked={manual} onChange={(e) => { setManual(e.target.checked); setWorkDirty(true); }} />
        Utiliser un tarif manuel pour ce projet</label>
      {manual && <label>Prix manuel (€/m² HT)<input type="number" inputMode="decimal" step="0.01" min="0"
        disabled={busy} value={price} onChange={(e) => { setPrice(e.target.value); setWorkDirty(true); }} required /></label>}
      <label>TVA (%)<input type="number" inputMode="decimal" step="0.0001" min="0" max="100"
        disabled={busy} value={vat} onChange={(e) => { setVat(e.target.value); setVatChanged(true); setWorkDirty(true); }} placeholder="Taux par défaut" /></label>
      {feeDirty && <p className="fee-hint">Enregistrez ou annulez les modifications d’honoraires avant de changer le budget.</p>}
      <button type="submit" disabled={busy || feeDirty}>Actualiser l’estimation</button>
      </form>
    </details>}
    {editingFees && result && <div className="flow-actions">
      {busy ? <button type="button" disabled>Voir l’estimation <span aria-hidden="true">→</span></button>
        : <a className="action" href={`${projectPath}/estimation`}>{fees?.amount_ht != null
          ? "Voir l’estimation" : "Voir l’estimation provisoire"} <span aria-hidden="true">→</span></a>}
    </div>}
  </section>;
}
