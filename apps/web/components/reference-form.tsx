"use client";

import { useEffect, useState, type FormEvent } from "react";
import { conditions, finishLevels, workTypes } from "./work-criteria";
import { WorkspaceScroll } from "./workspace-scroll";

type Costs = { retained_ht: string; quotes_ht: string; final_ht: string };
const blankCosts = { retained_ht: "", quotes_ht: "", final_ht: "" };
const costs = [["retained_ht", "Budget retenu"], ["quotes_ht", "Devis artisans"], ["final_ht", "Coût final"]] as const;
const scope = [
  ["work_type", "Type de travaux", workTypes], ["finish_level", "Gamme", finishLevels],
  ["initial_condition", "État initial", conditions],
] as const;

export function ReferenceForm({ login, onDirtyChange }: { login: string; onDirtyChange: (dirty: boolean) => void }) {
  const [catalog, setCatalog] = useState<Record<string, string>>();
  const [catalogError, setCatalogError] = useState(false);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const [lots, setLots] = useState<Record<string, Costs>>({});
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch("/api/references/catalog", { signal: controller.signal });
        if (response.status === 401) { window.location.replace(login); return; }
        if (!response.ok) throw new Error();
        setCatalog(await response.json());
      } catch {
        if (!controller.signal.aborted) setCatalogError(true);
      }
    }
    void read();
    return () => controller.abort();
  }, [login, catalogRetry]);

  useEffect(() => {
    onDirtyChange(dirty || busy);
    if (!dirty && !busy) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty, busy, onDirtyChange]);

  useEffect(() => {
    if (saved && !busy) window.location.replace(`/references/${saved}`);
  }, [saved, busy]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = Object.fromEntries([...new FormData(event.currentTarget).entries()].filter(([, value]) => value !== ""));
    const lot_costs = Object.fromEntries(Object.entries(lots).map(([key, values]) => [
      key, Object.fromEntries(Object.entries(values).filter(([, value]) => value !== "")),
    ]));
    setBusy(true);
    setError(undefined);
    try {
      const response = await fetch("/api/references", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, lot_costs }),
      });
      if (response.status === 401) { setError("session"); return; }
      if (!response.ok) { setError(response.status === 422 ? "invalid" : "failed"); return; }
      const result = await response.json();
      setDirty(false);
      setSaved(result.id);
    } catch {
      setError("failed");
    } finally {
      setBusy(false);
    }
  }

  return <form className="reference-form workspace-stack" method="post" onSubmit={submit} onChange={() => setDirty(true)}
    onInvalid={event => {
      const details = (event.target as HTMLElement).closest("details");
      if (details) details.open = true;
    }}>
    <WorkspaceScroll label="Informations du chantier">
      <h1>Nouveau chantier de référence</h1>
      {!catalog && !catalogError && <p role="status">Chargement…</p>}
      <fieldset className="reference-fieldset" disabled={busy || (!catalog && !catalogError)}>
        <label>Nom du chantier<input required name="name" maxLength={160} /></label>
        <div className="reference-fields">
          <label>Surface (m²)<input name="area_m2" type="number" step="0.01" min="0.01" max="99999999.99" inputMode="decimal" /></label>
          <label>Date du chantier<input name="completed_on" type="date" /></label>
          <label>Commune<input name="municipality" maxLength={120} /></label>
          <label>Département<input name="department" maxLength={120} /></label>
          <label>Région<input name="region" maxLength={120} /></label>
          {scope.map(([field, label, options]) => <label key={field}>{label}
            <select className="archi-select" name={field} defaultValue="">
              <option value="">Non renseigné</option>
              {options.map(([value, name]) => <option value={value} key={value}>{name}</option>)}
            </select>
          </label>)}
        </div>
        <details className="estimate-sources">
          <summary>Budget et coûts HT</summary>
          <div className="reference-fields">
            {([["initial_ht", "Budget initial"], ...costs] as const).map(([field, label]) => (
              <label key={field}>{label} (€)<input name={field} type="number" min="0" max="999999999999.99" step="0.01" inputMode="decimal" /></label>
            ))}
          </div>
        </details>
        <details className="estimate-sources">
          <summary>Coûts par lot</summary>
          {Object.entries(lots).map(([key, values]) => (
            <div className="reference-lot" role="group" key={key} aria-label={catalog?.[key] ?? key}>
              <strong>{catalog?.[key] ?? key}</strong>
              <div className="reference-fields">
                {costs.map(([field, label]) => <label key={field}>{label} HT (€)
                  <input value={values[field]} type="number" min="0" max="999999999999.99" step="0.01" inputMode="decimal"
                    onChange={event => setLots({ ...lots, [key]: { ...values, [field]: event.target.value } })} />
                </label>)}
              </div>
              <button type="button" className="secondary" aria-label={`Retirer le lot ${catalog?.[key] ?? key}`}
                onClick={() => {
                  setLots(Object.fromEntries(Object.entries(lots).filter(([id]) => id !== key)));
                  setDirty(true);
                }}>Retirer le lot</button>
            </div>
          ))}
          {catalogError ? <>
            <p role="alert">Liste des lots indisponible.</p>
            <button type="button" className="secondary" onClick={() => { setCatalogError(false); setCatalogRetry(catalogRetry + 1); }}>Réessayer les lots</button>
          </> : <div className="add-lot">
            <label>Lot
              <select className="archi-select" value={selected} disabled={!catalog}
                onChange={event => setSelected(event.target.value)}>
                <option value="">Sélectionner un lot</option>
                {Object.entries(catalog ?? {}).filter(([key]) => !(key in lots)).map(([key, label]) =>
                  <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <button type="button" className="secondary" disabled={!selected} onClick={() => {
              setLots({ ...lots, [selected]: blankCosts }); setSelected(""); setDirty(true);
            }}>Ajouter le lot</button>
          </div>}
        </details>
      </fieldset>
    </WorkspaceScroll>
    <footer className="workspace-footer">
      {error === "session" ? <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>
        : error && <p role="alert">{error === "invalid" ? "Vérifiez les données saisies." : "Enregistrement impossible. Votre saisie reste disponible."}</p>}
      <div className="flow-actions">
        <button type="submit" disabled={busy || (!catalog && !catalogError)}>{busy ? "Enregistrement…" : "Enregistrer la référence"}</button>
      </div>
    </footer>
  </form>;
}
