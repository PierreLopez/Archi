"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { conditions, finishLevels, workTypes, type WorkCriteria } from "./work-criteria";
import { useWorkspaceSnapshots } from "./workspace-snapshots";
import { WorkspaceScroll } from "./workspace-scroll";

type WorkType = NonNullable<WorkCriteria["work_type"]>;
type Finish = NonNullable<WorkCriteria["finish_level"]>;
type Condition = NonNullable<WorkCriteria["initial_condition"]>;
type Amount = string | number;
type Price = { work_type: WorkType; finish_level: Finish; initial_condition: Condition; price: Amount };
type Band = { min_area_m2: Amount; design: Amount; consultation: Amount; full: Amount };
type Lot = { key: string; name: string; weights: Record<WorkType, Amount> };
const similarity = [
  ["work_type", "Type de travaux"], ["finish_level", "Gamme"], ["area", "Surface"],
  ["initial_condition", "État initial"], ["location", "Localisation"],
] as const;
type Weights = Record<typeof similarity[number][0], Amount>;
type Settings = {
  prices: Price[]; fees: Band[]; lot_fallback: Lot[];
  vat_rate: Amount; grid_weight: Amount; weights: Weights;
  minimum_score: Amount; reference_limit: Amount;
};
export type RuleSet = { rules: Settings; revision: number; changed_at: string | null };
type History = { versions: RuleSet[]; before: number | null };
const tabs = [
  ["prices", "Prix au m²"], ["fees", "Honoraires"], ["comparables", "Comparables"], ["lots", "Lots"],
] as const;
type Tab = typeof tabs[number][0];
const missions = [["design", "Conception", "Concep."], ["consultation", "Consultation", "Consult."],
  ["full", "Complète", "Complète"]] as const;
const dateFR = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Paris" });
const percent = (value: Amount) => value === "" ? "" : Number((Number(value) * 100).toFixed(4));
const loadErrorMessage = "Impossible de charger les règles.";
const asRate = (value: string) => value === "" ? "" : (Number(value) / 100).toFixed(6);

function RateInput({ label, value, onChange }: { label?: string; value: Amount; onChange: (value: string) => void }) {
  const [input, setInput] = useState<string>();
  return <input type="number" inputMode="decimal" min="0" max="100" step="0.0001" required
    aria-label={label} value={input ?? percent(value)} onBlur={() => setInput(undefined)}
    onChange={event => {
      setInput(event.target.value);
      onChange(asRate(event.target.value));
    }} />;
}

function RateField({ label, value, onChange }: { label: string; value: Amount; onChange: (value: string) => void }) {
  return <label>{label}<RateInput value={value} onChange={onChange} /></label>;
}


function Prices({ rules, work, update }: { rules: Settings; work: WorkType; update: (next: Settings) => void }) {
  const values = rules.prices.filter(row => row.work_type === work);
  function set(finish: Finish, condition: Condition, price: string) {
    const prices = rules.prices.filter(row => row.work_type !== work || row.finish_level !== finish || row.initial_condition !== condition);
    if (price !== "") prices.push({ work_type: work, finish_level: finish, initial_condition: condition, price });
    update({ ...rules, prices });
  }
  return <div className="settings-scroll" tabIndex={0} role="region" aria-label="Prix au mètre carré HT">
    <table className="settings-table">
      <caption>Prix au m² HT (€)</caption>
      <thead><tr><th scope="col">État du bien</th>{finishLevels.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
      <tbody>{conditions.map(([condition, label]) => <tr key={condition}>
        <th scope="row">{label}</th>
        {finishLevels.map(([finish, name]) => <td key={finish}><input type="number" inputMode="decimal"
          aria-label={`Prix ${name} · ${label}`} min="0" max="999999999999.99" step="0.01"
          value={values.find(row => row.finish_level === finish && row.initial_condition === condition)?.price ?? ""}
          onChange={event => set(finish, condition, event.target.value)} /></td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function FeesTable({ rules, update }: { rules: Settings; update: (next: Settings) => void }) {
  function change(index: number, patch: Partial<Band>) {
    update({ ...rules, fees: rules.fees.map((band, row) => row === index ? { ...band, ...patch } : band) });
  }
  return <>
    <div className="settings-scroll" tabIndex={0} role="region" aria-label="Taux d’honoraires">
      <table className="settings-table settings-fees">
        <caption>Taux d’honoraires (%)</caption>
        <thead><tr><th scope="col">Dès (m²)</th>
          {missions.map(([key, label, short]) => <th key={key} scope="col" aria-label={label}>
            <span className="settings-full-label">{label}</span><span className="settings-short-label">{short}</span>
          </th>)}
          <th scope="col"><span className="visually-hidden">Actions</span></th>
        </tr></thead>
        <tbody>{rules.fees.map((band, index) => <tr key={index}>
          <td><input type="number" inputMode="decimal" min="0" max="99999999.99" step="0.01" required
            readOnly={index === 0} aria-label={`Seuil ${index + 1} (m²)`} value={band.min_area_m2}
            onChange={event => change(index, { min_area_m2: event.target.value })} /></td>
          {missions.map(([key, label]) => <td key={key}>
            <RateInput label={`${label} · seuil ${index + 1}`} value={band[key]}
              onChange={value => change(index, { [key]: value })} />
          </td>)}
          <td>{index > 0 && <button className="secondary settings-remove" type="button" aria-label={`Retirer le seuil ${index + 1}`}
            onClick={() => update({ ...rules, fees: rules.fees.filter((_, row) => row !== index) })}>×</button>}</td>
        </tr>)}</tbody>
      </table>
    </div>
    <button className="secondary" type="button" disabled={rules.fees.length >= 20} onClick={() => {
      const last = rules.fees[rules.fees.length - 1];
      update({ ...rules, fees: [...rules.fees, { ...last, min_area_m2: Number(last.min_area_m2) + 50 }] });
    }}>Ajouter un seuil</button>
  </>;
}

function Comparables({ rules, update }: { rules: Settings; update: (next: Settings) => void }) {
  return <>
    <div className="reference-fields">
      <RateField label="TVA par défaut (%)" value={rules.vat_rate} onChange={vat_rate => update({ ...rules, vat_rate })} />
      <RateField label="Part de la grille (%)" value={rules.grid_weight} onChange={grid_weight => update({ ...rules, grid_weight })} />
      <div className="settings-complement"><span>Part des comparables</span>
        <strong>{rules.grid_weight === "" ? "—" : `${Number((100 - Number(percent(rules.grid_weight))).toFixed(4))} %`}</strong></div>
      <RateField label="Similarité minimale (%)" value={rules.minimum_score} onChange={minimum_score => update({ ...rules, minimum_score })} />
      <label>Nombre maximal de références<input type="number" inputMode="numeric" min="1" max="5" required
        value={rules.reference_limit} onChange={event => update({ ...rules, reference_limit: event.target.value })} /></label>
    </div>
    <h2>Poids des critères (%)</h2>
    <div className="reference-fields">
      {similarity.map(([key, label]) => <RateField key={key} label={label} value={rules.weights[key]}
        onChange={value => update({ ...rules, weights: { ...rules.weights, [key]: value } })} />)}
    </div>
    <Total values={Object.values(rules.weights)} />
  </>;
}

function Total({ values }: { values: Amount[] }) {
  const total = Number((values.reduce<number>((sum, value) => sum + Number(value), 0) * 100).toFixed(4));
  return <p className="settings-total" data-valid={total === 100}>Total <strong>{total} %</strong>
    {total !== 100 && " · 100 % requis"}</p>;
}

function Lots({ rules, work, update }: { rules: Settings; work: WorkType; update: (next: Settings) => void }) {
  return <>
    <div className="reference-fields">
      {rules.lot_fallback.map(lot => <RateField key={lot.key} label={`${lot.name} (%)`} value={lot.weights[work]}
        onChange={value => update({ ...rules, lot_fallback: rules.lot_fallback.map(row =>
          row.key === lot.key ? { ...row, weights: { ...row.weights, [work]: value } } : row) })} />)}
    </div>
    <Total values={rules.lot_fallback.map(lot => lot.weights[work])} />
  </>;
}

export function EstimateSettings({ login, onDirtyChange }: { login: string; onDirtyChange: (dirty: boolean) => void }) {
  const { snapshots: { rules }, startRead, cancelRead, finishRead, beginUpdate, clearSection, clear } = useWorkspaceSnapshots();
  const [settings, setSettings] = useState(rules);
  const [historical, setHistorical] = useState<RuleSet>();
  const [history, setHistory] = useState<History>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("prices");
  const [work, setWork] = useState<WorkType>("full_renovation");
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<"loading" | "saving" | undefined>("loading");
  const busy = Boolean(pending);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    content.current?.scrollTo({ top: 0 });
  }, [tab, historical?.revision]);

  const read = useCallback(async (signal?: AbortSignal) => {
    setPending("loading");
    setError(undefined);
    const readVersion = startRead("rules");
    try {
      const response = await fetch("/api/settings/rules", { signal, cache: "no-store" });
      if (signal?.aborted) return;
      if (response.status === 401) { clear(); window.location.replace(login); return; }
      if (response.status === 403) {
        clearSection("rules");
        setSettings(undefined);
      }
      if (!response.ok) throw new Error();
      const data: RuleSet = await response.json();
      if (signal?.aborted) return;
      finishRead("rules", readVersion, data);
      setSettings(current => current && current.revision > data.revision ? current : data);
      setDirty(false);
    } catch {
      if (!signal?.aborted) setError(loadErrorMessage);
    } finally {
      cancelRead("rules", readVersion);
      if (!signal?.aborted) setPending(undefined);
    }
  }, [login, startRead, cancelRead, finishRead, clearSection, clear]);

  useEffect(() => {
    const controller = new AbortController();
    void read(controller.signal);
    return () => controller.abort();
  }, [read]);

  useEffect(() => {
    if (!rules || dirty) return;
    setSettings(current => !current || current.revision < rules.revision ? rules : current);
  }, [rules, dirty]);

  useEffect(() => {
    onDirtyChange(dirty);
    if (!dirty) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, onDirtyChange]);

  async function loadHistory(before?: number) {
    setHistoryBusy(true);
    setHistoryError(false);
    try {
      const response = await fetch(`/api/settings/rules/history${before ? `?before=${before}` : ""}`);
      if (!response.ok) throw new Error();
      const page: History = await response.json();
      setHistory(current => ({ before: page.before, versions: before ? [...(current?.versions ?? []), ...page.versions] : page.versions }));
    } catch {
      setHistoryError(true);
    } finally {
      setHistoryBusy(false);
    }
  }

  function update(rules: Settings) {
    if (!settings || historical || busy) return;
    setSettings({ ...settings, rules });
    setSaved(false);
    setDirty(true);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || busy || historical) return;
    setPending("saving");
    setError(undefined);
    const saveRules = beginUpdate("rules");
    try {
      const response = await fetch("/api/settings/rules", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ base_revision: settings.revision, rules: settings.rules }),
      });
      if (response.status === 401) { clear(); setError("session"); return; }
      const payload = await response.json().catch(() => undefined);
      if (response.status === 409) { setError("conflict"); return; }
      if (!response.ok) {
        const validation = Array.isArray(payload?.detail)
          ? payload.detail.find((issue: { type: string }) => issue.type === "value_error")?.msg : undefined;
        setError(validation?.replace(/^Value error, /, "").replace("Similarity weights must sum to 1", "Les poids des critères doivent totaliser 100 %.") ||
          (response.status === 422 ? "Vérifiez les seuils, tarifs et pourcentages dans les onglets." : "Enregistrement impossible. Les modifications restent disponibles."));
        return;
      }
      saveRules(current => current && current.revision > payload.revision ? current : payload);
      setSettings(payload);
      setSaved(true);
      setDirty(false);
      if (historyOpen) void loadHistory();
      else setHistory(undefined);
    } catch {
      setError("Enregistrement impossible. Les modifications restent disponibles.");
    } finally {
      setPending(undefined);
    }
  }

  const selected = historical ?? settings;
  return <section className="estimate-flow settings-view workspace-stack">
    <div className="workspace-chrome">
      <h1 ref={title} tabIndex={-1}>Règles d’estimation</h1>
      {!selected && busy && <p role="status">Chargement…</p>}
      {error === "session" ? <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>
        : error === "conflict" ? <>
          <p role="alert">Les règles ont changé dans un autre onglet. Votre saisie reste disponible.</p>
          <button type="button" className="secondary" disabled={busy} onClick={() => {
            if (window.confirm("Charger la dernière version et abandonner les modifications de cet onglet ?")) void read();
          }}>Charger la dernière version</button>
        </> : error && <>
          <p role="alert">{error}</p>
          {error === loadErrorMessage && <button className="secondary" type="button" disabled={busy || dirty}
            onClick={() => { void read(); }}>Réessayer</button>}
        </>}
      {selected && <>
        <p className="flow-caption">
          {selected.revision === 0 ? "Règles par défaut" : `Version ${selected.revision}`}
          {selected.changed_at && ` · ${dateFR.format(new Date(selected.changed_at))}`}
        </p>
        {historical && <button className="secondary" type="button" onClick={() => setHistorical(undefined)}>Revenir aux règles actuelles</button>}
        <nav className="settings-tabs" aria-label="Catégories de règles">
          {tabs.map(([key, label]) => <button key={key} className="secondary" aria-pressed={tab === key}
            type="button" onClick={() => setTab(key)}>{label}</button>)}
        </nav>
      </>}
    </div>
    {selected && <form method="post" className="settings-form workspace-stack" onSubmit={save}>
      <WorkspaceScroll label="Règles de la catégorie" ref={content}>
        {(tab === "prices" || tab === "lots") && <label className="settings-work">Type de travaux
          <select className="archi-select" value={work} onChange={event => setWork(event.target.value as WorkType)}>
            {workTypes.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>}
        <fieldset key={selected.revision} className="reference-fieldset" disabled={busy || Boolean(historical)}>
          {tab === "prices" && <Prices rules={selected.rules} work={work} update={update} />}
          {tab === "fees" && <FeesTable rules={selected.rules} update={update} />}
          {tab === "comparables" && <Comparables rules={selected.rules} update={update} />}
          {tab === "lots" && <Lots rules={selected.rules} work={work} update={update} />}
        </fieldset>
        <details className="estimate-sources settings-history" onToggle={event => {
          setHistoryOpen(event.currentTarget.open);
          if (event.currentTarget.open && !history && !historyBusy && !historyError) void loadHistory();
        }}>
          <summary>Historique des règles</summary>
          {historyBusy && <p role="status">Chargement…</p>}
          {historyError && <>
            <p role="alert">Historique indisponible.</p>
            <button type="button" className="secondary" onClick={() => { void loadHistory(history?.before ?? undefined); }}>Réessayer</button>
          </>}
          {history?.versions.length === 0 && <p>Aucune version personnelle.</p>}
          {history && history.versions.length > 0 && <ul className="correction-history">
            {history.versions.map(row => <li key={row.revision}>
              <button type="button" className="secondary" onClick={() => {
                setHistorical(row);
                title.current?.focus();
              }}>Voir la version {row.revision}</button>
              {row.changed_at && <time dateTime={row.changed_at}>{dateFR.format(new Date(row.changed_at))}</time>}
            </li>)}
          </ul>}
          {history?.before && !historyError && <button type="button" className="secondary" disabled={historyBusy}
            onClick={() => { void loadHistory(history.before ?? undefined); }}>Versions précédentes</button>}
        </details>
      </WorkspaceScroll>
      {!historical && <footer className="workspace-footer">
        {saved && <p role="status">Règles enregistrées pour les prochains calculs.</p>}
        <div className="flow-actions">
          <button type="submit" disabled={busy || !dirty || error === "conflict"}>
            {pending === "saving" ? "Enregistrement…" : "Enregistrer les règles"}
          </button>
        </div>
      </footer>}
    </form>}
  </section>;
}
