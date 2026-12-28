"use client";

import Link from "next/link";
import type { ConfirmNavigation } from "./navigation-guard";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { formatEstimateAmount as amount } from "./estimate-amount";
import { ArchitectFeesForm, feeModeNames, missionNames, type Fees, type FeeSettings } from "./architect-fees";

import { ReferenceDialog } from "./reference-detail";
import { CorrectionForm, CorrectionHistory, type Correction, type Version } from "./estimate-corrections";
import { WorkspaceScroll } from "./workspace-scroll";

type Comparable = {
  id: string; name: string; date: string | null;
  source: "final" | "quotes" | "retained"; cost_ht: string;
  price_per_m2_ht: string; score: string; missing: string[];
};
export type EstimateResult = {
  price_per_m2_ht: string; budget_ht: string; vat: string; vat_rate: string; budget_ttc: string;
  vat_breakdown?: { rate: string; base_ht: string; vat: string }[];
  source: "grid" | "mixed" | "manual"; rule_source: "default" | "personal"; grid_price: string | null;
  comparable_price: string | null; grid_weight: string; comparable_weight: string; comparables: Comparable[];
  fees?: Fees;
  version?: Version; initial?: Version; adjusted?: boolean; source_unit_price?: string;
  difference_ht?: string; difference_rate?: string | null;
  lot_options?: { key: string; name: string; amount_ht: string }[];
  lots?: { key: string; name: string; amount_ht: string; mode?: "total" | "items" }[];
  lot_conflict?: string | null;
  calculation_inputs?: { area_m2: string };
  rule_version?: { source: "default" | "personal"; revision: number };
};
type Options = {
  manual_price?: string; vat_rate?: string; use_grid?: boolean; fee_settings?: FeeSettings;
  correction?: Correction;
  recalculate?: { request_id: string; base_version_id: string };
  promote_tariff?: boolean;
  fee_decision?: { choice: "keep" | "automatic"; budget_ht: string };
};

const percentage = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 4 });
const dateFR = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" });
const vatPercentage = (rate: string) => (Number(rate) * 100).toFixed(4).replace(/\.?0+$/, "");
const pct = (value: string) => percentage.format(Number(value));
const sources = { final: "Coût final", quotes: "Devis artisans", retained: "Estimation retenue" };

function priceOrigin({ source, rule_source, comparables, grid_weight, comparable_weight }: EstimateResult) {
  if (source === "manual") return "Tarif manuel";
  const grid = rule_source === "personal" ? "Grille personnalisée" : "Grille par défaut";
  if (source === "grid") return `${grid} · Aucun comparable`;
  const count = comparables.length;
  const contributions = [];
  if (Number(grid_weight) > 0) contributions.push(`${grid} à ${pct(grid_weight)}`);
  if (Number(comparable_weight) > 0) {
    contributions.push(`${count} ${count === 1 ? "chantier comparable" : "chantiers comparables"} à ${pct(comparable_weight)}`);
  }
  return contributions.join(" · ");
}

function scenarioAmount(budget: string, variation: number) {
  const [whole, fraction = ""] = budget.split(".");
  const cents = BigInt(whole + fraction.padEnd(2, "0"));
  const scenario = (cents * BigInt(100 + variation) + BigInt(50)) / BigInt(100);
  const digits = scenario.toString().padStart(3, "0");
  return amount(`${digits.slice(0, -2)}.${digits.slice(-2)}`);
}

function BudgetRange({ budget }: { budget: string }) {
  const [variation, setVariation] = useState("10");
  const valid = /^\d{1,3}$/.test(variation) && Number(variation) <= 100;
  return <details className="estimate-sources budget-range">
    <summary>Fourchette indicative HT</summary>
    <div className="budget-range-body">
      <label>Marge autour du budget HT (%)
        <input type="number" inputMode="numeric" min="0" max="100" step="1" value={variation}
          aria-invalid={!valid || undefined} aria-describedby="range-description"
          onChange={event => setVariation(event.target.value)} />
      </label>
      <p id="range-description" className="source-note">La marge simule une variation du budget affiché.</p>
      {valid ? <dl aria-live="polite">
        <div><dt>Scénario bas</dt><dd>{scenarioAmount(budget, -Number(variation))}</dd></div>
        <div><dt>Scénario haut</dt><dd>{scenarioAmount(budget, Number(variation))}</dd></div>
      </dl> : <p role="status">Saisissez un pourcentage entier entre 0 et 100.</p>}
    </div>
  </details>;
}

type OpenReference = (id: string, link: HTMLAnchorElement) => void;

function ComparableRows({ items, onReference }: { items: Comparable[]; onReference: OpenReference }) {
  return <ul className="comparable-list">
    {items.map((item) => <li key={item.id}>
      <div>
        <strong>{/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id) ?
          <a className="comparable-link" href={`/references/${item.id}`} onClick={event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
            event.preventDefault();
            onReference(item.id, event.currentTarget);
          }}>{item.name}</a> : item.name}</strong>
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

function EstimateSources({ result, onReference, onRecalculate, disabled }: {
  result: EstimateResult; onReference: OpenReference; onRecalculate?: () => void; disabled: boolean;
}) {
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
          <tr><th scope="row">Tarif manuel</th><td>{amount(result.source_unit_price ?? result.price_per_m2_ht)}</td><td>100 %</td></tr>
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
    {result.rule_version && <p className="source-note">
      Règles {result.rule_version.source === "default" ? "par défaut" : "personnelles"} · Version {result.rule_version.revision}
    </p>}
    {count > 0 && <details className="source-references">
      <summary>{count} {count === 1 ? "chantier retenu" : "chantiers retenus"}</summary>
      <ComparableRows items={result.comparables.slice(0, 3)} onReference={onReference} />
      {count > 3 && <details className="source-references">
        <summary>{count - 3} {count === 4 ? "autre chantier" : "autres chantiers"}</summary>
        <ComparableRows items={result.comparables.slice(3)} onReference={onReference} />
      </details>}
    </details>}
    {onRecalculate && <button className="secondary" type="button" disabled={disabled}
      onClick={onRecalculate}>Recalculer avec les règles actuelles</button>}
  </details>;
}

const shortMissions = {
  design: missionNames.design,
  consultation: "Conception et consultation",
  full: "Mission complète",
};

export function InitialEstimate({ projectId, projectArea, login, onDirtyChange, canEditWork, initialResult, confirmNavigation }: {
  projectId: string; projectArea?: string | number; login: string; onDirtyChange: (dirty: boolean) => void;
  canEditWork: boolean;
  initialResult?: EstimateResult;
  confirmNavigation: ConfirmNavigation;
}) {
  // The result is a one-time handoff from the save response for this project.
  const [seed] = useState(initialResult);
  const [result, setResult] = useState(seed);
  const [reference, setReference] = useState<string>();
  const referenceLink = useRef<HTMLAnchorElement>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(!seed);
  const [manual, setManual] = useState(seed?.source === "manual");
  const [promote, setPromote] = useState(false);
  const [tariffNotice, setTariffNotice] = useState<{ state: "saved" | "conflict" | "retry"; id: string; price: string }>();
  const [vat, setVat] = useState(seed ? vatPercentage(seed.vat_rate) : "");
  const [vatChanged, setVatChanged] = useState(false);
  const [price, setPrice] = useState(seed?.source === "manual" ? seed.source_unit_price ?? seed.price_per_m2_ht : "");
  const lastOptions = useRef<Options>({});
  const [feeDirty, setFeeDirty] = useState(false);
  const [correcting, setCorrecting] = useState(false);
  const correctionButton = useRef<HTMLButtonElement>(null);
  const correctionTitle = useRef<HTMLHeadingElement>(null);
  const restoreCorrectionFocus = useRef(false);
  const [feesOpen, setFeesOpen] = useState(false);
  const feeAdjustmentTitle = useRef<HTMLHeadingElement>(null);
  const [correctionDirty, setCorrectionDirty] = useState(false);
  const [workDirty, setWorkDirty] = useState(false);
  const [changedSinceRequest, setChangedSinceRequest] = useState(false);
  const [adjustRevision, setAdjustRevision] = useState(0);
  const dirty = feeDirty || workDirty || correctionDirty || (busy && Object.keys(lastOptions.current).length > 0);

  useEffect(() => {
    onDirtyChange(dirty);
    if (!dirty) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, onDirtyChange]);

  useLayoutEffect(() => {
    if (correcting) correctionTitle.current?.focus();
    else if (restoreCorrectionFocus.current) {
      correctionButton.current?.focus();
      restoreCorrectionFocus.current = false;
    }
  }, [correcting]);

  useLayoutEffect(() => {
    if (feesOpen) feeAdjustmentTitle.current?.focus();
  }, [feesOpen]);

  const promoteTariff = useCallback(async (id: string, price: string) => {
    try {
      const response = await fetch(`/api/projects/${projectId}/tariff-rule`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ version_id: id, price }),
      });
      const payload = response.ok ? undefined : await response.json().catch(() => undefined);
      setTariffNotice({ id, price, state: response.ok ? "saved" : payload?.detail?.code === "tariff_exists" ? "conflict" : "retry" });
    } catch {
      setTariffNotice({ id, price, state: "retry" });
    }
  }, [projectId]);

  const calculate = useCallback(async (options: Options = {}, signal?: AbortSignal) => {
    lastOptions.current = options;
    setChangedSinceRequest(false);
    setBusy(true);
    setError(undefined);
    try {
      const response = await fetch(`/api/projects/${projectId}/initial-estimate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Archi-Versions": "true" },
        body: JSON.stringify({
          manual_price: options.manual_price, vat_rate: options.vat_rate, use_grid: options.use_grid,
          fee_settings: options.fee_settings, fee_decision: options.fee_decision,
          correction: options.correction, recalculate: options.recalculate,
        }),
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
      const data: EstimateResult = await response.json();
      setResult(data);
      if (options.promote_tariff && options.manual_price && data.version) {
        setPromote(false);
        await promoteTariff(data.version.id, options.manual_price);
      }
      if (options.fee_settings) setFeeDirty(false);
      if (options.correction) {
        restoreCorrectionFocus.current = true;
        setCorrectionDirty(false);
        setCorrecting(false);
      }
      if (!options.fee_settings && !options.fee_decision) {
        setVat(vatPercentage(data.vat_rate));
        setVatChanged(false);
        setWorkDirty(false);
        setPrice(data.source === "manual" ? data.source_unit_price ?? data.price_per_m2_ht : "");
        setManual(data.source === "manual");
      }
    } catch {
      if (!signal?.aborted) setError("unavailable");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [projectId, promoteTariff]);

  useEffect(() => {
    if (seed) return;
    const controller = new AbortController();
    void calculate({}, controller.signal);
    return () => controller.abort();
  }, [calculate, seed]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (feeDirty || correctionDirty) return;
    const options: Options = {
      vat_rate: !vatChanged || vat === "" ? undefined : (Number(vat) / 100).toFixed(6),
      manual_price: manual && price !== "" && (!result?.adjusted || price !== result.source_unit_price) ? price : undefined,
      use_grid: !manual && result?.source === "manual",
      promote_tariff: manual && promote && price !== "" ? true : undefined,
    };
    void calculate(options);
  }

  const fees = result?.fees;
  const genericError = error && !["criteria_missing", "tariff_missing", "session", "fee_budget_changed", "draft_changed"].includes(error);
  const retryCorrection = genericError && lastOptions.current.correction;

  const content = <>
    <div className="estimate-heading">
      <h2 id="estimate-title">Estimation du projet</h2>
      {canEditWork && !correcting && error !== "criteria_missing" &&
        <Link href={`/projets/${projectId}/travaux`} onNavigate={confirmNavigation}>Modifier les travaux</Link>}
    </div>
    {result && <p className="flow-caption">{result.version ?
      <>Version du <time dateTime={result.version.created_at}>{dateFR.format(new Date(result.version.created_at))}</time></>
      : "Résultat provisoire"}</p>}
    {busy && <p role="status">{result ? "Calcul de l’estimation…" : "Chargement de l’estimation…"}</p>}
    {!result && !busy && <p>Estimation non calculée.</p>}
    {error === "criteria_missing" && <>
      <p role="alert">Complétez le type de travaux, la gamme et l’état initial dans l’étape Travaux.</p>
      <Link className="action" href={`/projets/${projectId}/travaux`} onNavigate={confirmNavigation}>Reprendre la saisie</Link>
    </>}
    {error === "tariff_missing" && <p role="alert">Aucun tarif ne correspond à ces critères. Saisissez un prix au m² pour ce projet.</p>}
    {error === "session" && <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>}
    {(error === "fee_budget_changed" || error === "draft_changed") && <>
      <p role="alert">Le projet a changé depuis le dernier calcul. Actualisez le résultat avant de poursuivre.</p>
      <button className="secondary" type="button" disabled={busy || feeDirty} onClick={() => { void calculate(); }}>Actualiser le résultat</button>
    </>}
    {genericError && !retryCorrection && <>
      <p role="alert">Le calcul ou son enregistrement a échoué. Les données saisies restent disponibles.</p>
      <button className="secondary" type="button" disabled={busy || changedSinceRequest || (feeDirty && !lastOptions.current.fee_settings)}
        onClick={() => { void calculate(lastOptions.current); }}>Réessayer</button>
    </>}
    {result && <>
      <div className="result-banner">
        <dl className="result-main">
          <dt>{result.adjusted ? "Budget retenu HT" : "Budget travaux HT"}</dt><dd className="estimate-total">{amount(result.budget_ht)}</dd>
          <dd className="result-origin">Base du calcul · {priceOrigin(result)}</dd>
        </dl>
        <div className="result-side">
          <dl>
            <dt>Honoraires HT</dt>
            <dd className="result-fee">{fees?.decision_required ? "À confirmer" : fees?.amount_ht != null ? amount(fees.amount_ht) : "À calculer"}</dd>
            {fees && !fees.decision_required && <dd className="fee-hint">
              {feeModeNames[fees.settings.mode]}{fees.effective_rate !== null && ` · ${pct(fees.effective_rate)}`}
            </dd>}
            <dt className="visually-hidden">Prix au m² HT</dt>
            <dd className="result-unit">{amount(result.price_per_m2_ht)}/m² HT</dd>
          </dl>
        </div>
      </div>
      {(result.version || (fees && !fees.decision_required)) && <div className="fee-form-actions estimate-actions"
        data-pinned={(!correcting && !feesOpen) || undefined}>
        {result.version && <>
          <button ref={correctionButton} className="secondary" type="button" aria-expanded={correcting}
            aria-controls={correcting ? "budget-correction" : undefined} disabled={busy || feeDirty || workDirty || correcting}
            onClick={() => { setFeesOpen(false); setCorrecting(true); }}>Ajuster le budget</button>
          <Link className="action" href={`/projets/${projectId}/lots`} onNavigate={confirmNavigation}>Affiner par lot <span aria-hidden="true">→</span></Link>
        </>}
        {fees && !fees.decision_required && <button className="secondary" type="button" aria-expanded={feesOpen}
          aria-controls="fee-adjustment" disabled={correcting}
          onClick={() => setFeesOpen(open => !open)}>Ajuster les honoraires</button>}
      </div>}
      {result.version && correcting && <section id="budget-correction" className="estimate-sources correction-editor" aria-labelledby="correction-title">
        <h2 id="correction-title" tabIndex={-1} ref={correctionTitle}>Ajuster le budget</h2>
        {retryCorrection && <>
          <p role="alert">La version n’a pas pu être enregistrée. Les données saisies restent disponibles.</p>
          <button type="button" className="secondary" disabled={busy || changedSinceRequest}
            onClick={() => { void calculate(lastOptions.current); }}>Réessayer</button>
        </>}
        {result.lots?.some(lot => lot.mode === "items") && (
          <p className="fee-hint">Les lots dont le montant change repassent en montant global. Leurs postes restent disponibles.</p>
        )}
        <CorrectionForm version={result.version} lots={result.lot_conflict ? [] : result.lot_options ?? []} disabled={busy || feeDirty || workDirty || error === "draft_changed"}
          onChange={() => { setCorrectionDirty(true); setChangedSinceRequest(true); }}
          onSave={(correction) => { void calculate({ correction }); }}
          onCancel={() => {
            restoreCorrectionFocus.current = true;
            setCorrecting(false);
            setCorrectionDirty(false);
            setChangedSinceRequest(true);
          }} />
      </section>}
      {fees && !fees.decision_required && <section id="fee-adjustment" className="estimate-sources fee-details" hidden={!feesOpen}
        aria-labelledby="fee-adjustment-title">
        <h3 id="fee-adjustment-title" tabIndex={-1} ref={feeAdjustmentTitle}>Réglage des honoraires</h3>
        {fees.amount_ttc != null && fees.vat != null && <dl className="fee-breakdown">
          <div><dt>TVA</dt><dd>{amount(fees.vat)}</dd></div>
          <div><dt>Honoraires TTC</dt><dd>{amount(fees.amount_ttc)}</dd></div>
        </dl>}
        <ArchitectFeesForm key={`${adjustRevision}:${JSON.stringify(fees.settings)}`}
          fees={fees} busy={busy || correctionDirty} onDirty={() => { setFeeDirty(true); setChangedSinceRequest(true); }}
          onCancel={feeDirty ? () => { setFeeDirty(false); setChangedSinceRequest(true); setAdjustRevision((value) => value + 1); } : undefined}
          onSave={(fee_settings) => { void calculate({ fee_settings }); }} />
      </section>}
      {!fees?.decision_required && <label className="result-mission">
        Mission
        <select className="archi-select" value={(busy && lastOptions.current.fee_settings?.mission) || fees?.settings.mission || ""}
          disabled={busy || feeDirty || correcting} onChange={(event) => {
            const mission = event.target.value as FeeSettings["mission"];
            if (mission) void calculate({ fee_settings: { ...(fees?.settings ?? { mode: "grid" }), mission } });
          }}>
          <option value="" disabled>Choisir une mission</option>
          {Object.entries(shortMissions).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>}
      <dl className="result-tax">
        <div><dt>{(result.vat_breakdown?.length ?? 0) > 1 ? "TVA" : `TVA (${pct(result.vat_breakdown?.[0]?.rate ?? result.vat_rate)})`}</dt><dd>{amount(result.vat)}</dd></div>
        <div><dt>Budget travaux TTC</dt><dd>{amount(result.budget_ttc)}</dd></div>
      </dl>
      <BudgetRange budget={result.budget_ht} />
      {(result.vat_breakdown?.length ?? 0) > 1 && <details className="estimate-sources">
        <summary>Détail de la TVA</summary>
        <dl className="result-tax">
          {result.vat_breakdown?.map(line => <div key={line.rate}>
            <dt>{pct(line.rate)} · {amount(line.base_ht)} HT</dt><dd>{amount(line.vat)}</dd>
          </div>)}
        </dl>
      </details>}
      {result.calculation_inputs && <p className="source-note">
        Surface utilisée pour cette version · {new Intl.NumberFormat("fr-FR").format(Number(result.calculation_inputs.area_m2))} m²
        {projectArea != null && Number(projectArea) !== Number(result.calculation_inputs.area_m2) &&
          ` · Surface actuelle du projet ${new Intl.NumberFormat("fr-FR").format(Number(projectArea))} m²`}
      </p>}
      {result.initial && result.difference_ht != null && (result.adjusted || Number(result.difference_ht) !== 0) && (
        <dl className="result-tax">
          <div><dt>{result.initial.source === "manual" ? "Estimation initiale" : "Estimation automatique initiale"}</dt>
            <dd>{amount(result.initial.budget_ht)} HT</dd></div>
          <div><dt>Écart</dt><dd>{Number(result.difference_ht) > 0 && "+"}{amount(result.difference_ht)}
            {result.difference_rate != null && ` (${Number(result.difference_rate) > 0 ? "+" : ""}${pct(result.difference_rate)})`}
          </dd></div>
        </dl>
      )}
      {fees?.decision_required && <section className="fee-decision" aria-labelledby="fee-decision-title">
        <h3 id="fee-decision-title">Le budget travaux a changé</h3>
        <p>Conserver le forfait de {amount(fees.settings.amount_ht ?? "0")} HT ?</p>
        <div>
          <button type="button" disabled={busy || correctionDirty} onClick={() => { void calculate({
            fee_decision: { choice: "keep", budget_ht: result.budget_ht },
          }); }}>Conserver le forfait</button>
          <button type="button" className="secondary" disabled={busy || correctionDirty} onClick={() => { void calculate({
            fee_decision: { choice: "automatic", budget_ht: result.budget_ht },
          }); }}>Recalculer au taux grille</button>
        </div>
      </section>}
      {result.lots && result.lots.length > 0 && <section className="result-lots" aria-labelledby="result-lots-title">
        <h2 id="result-lots-title">Répartition par lot</h2>
        <ul>{result.lots.map(lot => <li key={lot.key}>
          <span>{lot.name}</span><strong>{amount(lot.amount_ht)}</strong>
        </li>)}</ul>
      </section>}
      {result.version && <>
        <CorrectionHistory key={result.version.id} current={result.version.id} projectId={projectId} amount={amount} />
        <Link className="reference-back" href={`/projets/${projectId}/historique`} onNavigate={confirmNavigation}>Voir toutes les versions</Link>
      </>}
      <EstimateSources result={result} onReference={(id, link) => { referenceLink.current = link; setReference(id); }} disabled={dirty || busy}
        onRecalculate={result.version ? () => {
          if (result.version && window.confirm("Créer une nouvelle version avec les règles actuelles ? Les ajustements précédents seront conservés dans les versions précédentes.")) {
            void calculate({ recalculate: { request_id: crypto.randomUUID(), base_version_id: result.version.id } });
          }
        } : undefined} />
    </>}
    {tariffNotice?.state === "saved" && <p role="status">Tarif enregistré dans vos règles.</p>}
    {tariffNotice?.state === "conflict" && <p role="alert">Un tarif existe déjà pour cette combinaison. Vérifiez vos paramètres.</p>}
    {tariffNotice?.state === "retry" && <p role="alert">L’estimation est enregistrée. Le tarif reste à ajouter aux paramètres.{" "}
      <button className="secondary" type="button" onClick={() => { void promoteTariff(tariffNotice.id, tariffNotice.price); }}>Réessayer l’ajout</button></p>}
    {reference && <ReferenceDialog id={reference} login={login} onClose={() => {
      setReference(undefined);
      referenceLink.current?.focus();
      referenceLink.current = null;
    }} />}
    {(result || error === "tariff_missing") && <details className="estimate-sources work-price-details"
      open={error === "tariff_missing" ? true : undefined}>
      <summary>Tarif travaux et TVA</summary>
      <form className="estimate-options" method="post" onSubmit={submit}>
      <label className="inline-choice"><input type="checkbox" disabled={busy || correctionDirty} checked={manual} onChange={(e) => { setManual(e.target.checked); setWorkDirty(true); setChangedSinceRequest(true); }} />
        Utiliser un tarif manuel pour ce projet</label>
      {manual && <label>Prix manuel (€/m² HT)<input type="number" inputMode="decimal" step="0.01" min="0"
        disabled={busy || correctionDirty} value={price} onChange={(e) => { setPrice(e.target.value); setWorkDirty(true); setChangedSinceRequest(true); }} required /></label>}
      {manual && error === "tariff_missing" && <label className="inline-choice">
        <input type="checkbox" checked={promote} disabled={busy} onChange={event => {
          setPromote(event.target.checked); setChangedSinceRequest(true);
        }} /> Enregistrer ce prix dans mes règles
      </label>}
      <label>TVA (%)<input type="number" inputMode="decimal" step="0.0001" min="0" max="100"
        disabled={busy || correctionDirty} value={vat} onChange={(e) => { setVat(e.target.value); setVatChanged(true); setWorkDirty(true); setChangedSinceRequest(true); }} placeholder="Taux par défaut" /></label>
      <p className="fee-hint">Taux par défaut des travaux et des honoraires. Ajustez les taux des travaux dans les lots.</p>
      {feeDirty && <p className="fee-hint">Enregistrez ou annulez les modifications d’honoraires avant de changer le budget.</p>}
      <button type="submit" disabled={busy || feeDirty || correctionDirty}>Actualiser l’estimation</button>
      </form>
    </details>}
  </>;

  return <section className="estimate-panel workspace-stack" aria-labelledby="estimate-title">
    <WorkspaceScroll label="Résultat de l’estimation">{content}</WorkspaceScroll>
  </section>;
}
