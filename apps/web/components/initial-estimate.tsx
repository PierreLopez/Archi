"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

type Comparable = {
  id: string; name: string; date: string | null;
  source: "final" | "quotes" | "retained"; cost_ht: string;
  price_per_m2_ht: string; score: string; missing: string[];
};
type Result = {
  price_per_m2_ht: string; budget_ht: string; vat: string; vat_rate: string; budget_ttc: string;
  source: "grid" | "mixed" | "manual"; rule_source: "default" | "personal"; grid_price: string | null;
  comparable_price: string | null; grid_weight: string; comparable_weight: string; comparables: Comparable[];
};
type Options = { manual_price?: string; vat_rate?: string; use_grid?: boolean };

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

export function InitialEstimate({ projectId, login }: { projectId: string; login: string }) {
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [manual, setManual] = useState(false);
  const [vat, setVat] = useState("");
  const [vatChanged, setVatChanged] = useState(false);
  const [price, setPrice] = useState("");
  const lastOptions = useRef<Options>({});

  const calculate = useCallback(async (options: Options = {}, signal?: AbortSignal) => {
    lastOptions.current = options;
    setBusy(true);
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
      setVat((Number(data.vat_rate) * 100).toFixed(4).replace(/\.?0+$/, ""));
      setVatChanged(false);
      setPrice(data.source === "manual" ? data.price_per_m2_ht : "");
      setManual(data.source === "manual");
    } catch {
      if (!signal?.aborted) setError("unavailable");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [projectId]);

  useEffect(() => {
    const controller = new AbortController();
    void calculate({}, controller.signal);
    return () => controller.abort();
  }, [calculate]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const options: Options = {
      vat_rate: !vatChanged || vat === "" ? undefined : (Number(vat) / 100).toFixed(6),
      manual_price: manual && price !== "" ? price : undefined,
      use_grid: !manual && result?.source === "manual",
    };
    void calculate(options);
  }

  return <section className="estimate-panel" aria-labelledby="estimate-title">
    <h2 id="estimate-title">Estimation initiale</h2>
    {busy && <p role="status">Calcul de l’estimation…</p>}
    {!result && !busy && <p>Estimation non calculée.</p>}
    {error === "criteria_missing" && <p role="alert">Complétez le type de travaux, la gamme et l’état initial dans l’étape Travaux.</p>}
    {error === "tariff_missing" && <p role="alert">Aucun tarif ne correspond à ces critères. Saisissez un prix au m² pour ce projet.</p>}
    {error === "session" && <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>}
    {error && !["criteria_missing", "tariff_missing", "session"].includes(error) && <>
      <p role="alert">Le calcul ou son enregistrement a échoué. Les données saisies restent disponibles.</p>
      <button className="secondary" type="button" onClick={() => { void calculate(lastOptions.current); }}>Réessayer</button>
    </>}
    {result && <>
      <p className="draft-label">Estimation provisoire</p>
      <dl className="estimate-totals">
        <div><dt>Budget travaux HT</dt><dd className="estimate-total">{amount(result.budget_ht)}</dd></div>
        <div><dt>Honoraires HT</dt><dd>À calculer</dd></div>
        <div><dt>Prix au m² HT</dt><dd>{amount(result.price_per_m2_ht)} / m²</dd></div>
        <div><dt>TVA ({pct(result.vat_rate)})</dt><dd>{amount(result.vat)}</dd></div>
        <div><dt>Budget travaux TTC</dt><dd>{amount(result.budget_ttc)}</dd></div>
      </dl>
      <details className="estimate-sources">
        <summary>Voir les sources du calcul</summary>
        {result.source === "manual" && <p>Tarif saisi pour ce projet. Il est utilisé seul.</p>}
        {result.source === "grid" && <p>Aucun comparable exploitable. Le prix provient intégralement de la grille.</p>}
        {result.source !== "manual" && result.grid_price && <p>
          Grille {result.rule_source === "personal" ? "personnalisée" : "par défaut"}
          {" · "}{amount(result.grid_price)} / m² HT · {pct(result.grid_weight)} du calcul
        </p>}
        {result.comparable_price && <p>
          Moyenne pondérée des comparables · {amount(result.comparable_price)} / m² HT · {pct(result.comparable_weight)} du calcul
        </p>}
        {result.comparables.length > 0 && <ul className="comparable-list">
          {result.comparables.slice(0, 3).map((item) => <li key={item.id}>
            <strong>{item.name}</strong>
            <span>{item.date ? dateFR.format(new Date(item.date + "T00:00:00Z")) : "Date indisponible"} · {sources[item.source]}</span>
            <span>{amount(item.price_per_m2_ht)} / m² HT · Similarité {pct(item.score)}</span>
            {item.missing.length > 0 && <span>Certains critères de comparaison sont manquants.</span>}
          </li>)}
        </ul>}
        {result.comparables.length > 3 && <details>
          <summary>Autres comparables utilisés</summary>
          <ul className="comparable-list">{result.comparables.slice(3).map((item) => <li key={item.id}>
            <strong>{item.name}</strong>
            <span>{item.date ? dateFR.format(new Date(item.date + "T00:00:00Z")) : "Date indisponible"} · {sources[item.source]}</span>
            <span>{amount(item.price_per_m2_ht)} / m² HT · Similarité {pct(item.score)}</span>
          </li>)}</ul>
        </details>}
      </details>
    </>}
    {(result || error === "tariff_missing") && <form className="estimate-options" method="post" onSubmit={submit}>
      <label className="inline-choice"><input type="checkbox" checked={manual} onChange={(e) => setManual(e.target.checked)} />
        Utiliser un tarif manuel pour ce projet</label>
      {manual && <label>Prix manuel (€/m² HT)<input type="number" inputMode="decimal" step="0.01" min="0"
        value={price} onChange={(e) => setPrice(e.target.value)} required /></label>}
      <label>TVA (%)<input type="number" inputMode="decimal" step="0.0001" min="0" max="100"
        value={vat} onChange={(e) => { setVat(e.target.value); setVatChanged(true); }} placeholder="Taux par défaut" /></label>
      <button type="submit" disabled={busy}>Actualiser l’estimation</button>
    </form>}
  </section>;
}
