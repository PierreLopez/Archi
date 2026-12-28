"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { WorkspaceScroll } from "./workspace-scroll";

type Version = { id: string; created_at: string; budget_ht: string; comment: string; target: string | null; name?: string | null };
type Detail = Version & {
  fees_ht: string | null; fee_pending: boolean; area_m2: string;
  lots: { key: string; name: string; amount_ht: string }[];
  lots_allocated?: boolean;
};
type HistoryData = { versions: Version[]; before: string | null; current: string | null; initial: string | null; approved?: string | null };
type Restore = { version_id: string; base_version_id: string; request_id: string };

const dates = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "medium" });
const compactDates = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });
const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", signDisplay: "negative" });
const labels: Record<string, string> = {
  budget: "Correction du budget", unit_price: "Correction du prix au m²", lot: "Correction d’un lot",
  lots: "Lots détaillés", rules: "Recalcul des règles", restore: "Restauration",
};

function pennies(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0").slice(0, 2));
}

function money(value: bigint, showChange = false) {
  const magnitude = value < BigInt(0) ? -value : value;
  const cents = String(magnitude % BigInt(100)).padStart(2, "0");
  const formatted = euros.formatToParts(magnitude / BigInt(100))
    .map(part => part.type === "fraction" ? cents : part.value).join("");
  return (value < BigInt(0) ? "−" : value > BigInt(0) && showChange ? "+" : "") + formatted;
}
const dateLabel = (version: Version) => dates.format(new Date(version.created_at));
const amount = (value: string | null) => value === null ? "—" : money(pennies(value));
const feeLabel = (version: Detail) => version.fee_pending ? "À confirmer" : amount(version.fees_ht);

function VersionDate({ version }: { version: Version }) {
  const full = dateLabel(version);
  return <time dateTime={version.created_at} title={full} aria-label={full}>
    <span className="history-date-full">{full}</span>
    <span className="history-date-compact">{compactDates.format(new Date(version.created_at))}</span>
  </time>;
}

function ComparedVersions({ older, newer }: { older: Detail; newer: Detail }) {
  const lots = new Map(newer.lots.map(lot => [lot.key, lot]));
  const before = new Map(older.lots.map(lot => [lot.key, lot]));
  const keys = [...new Set([...before.keys(), ...lots.keys()])];
  const olderAllocated = older.lots_allocated ?? before.size > 0;
  const newerAllocated = newer.lots_allocated ?? lots.size > 0;

  const budgetChange = money(pennies(newer.budget_ht) - pennies(older.budget_ht), true);
  const feesChange = older.fees_ht !== null && newer.fees_ht !== null
    ? money(pennies(newer.fees_ht) - pennies(older.fees_ht), true) : "—";

  function line(label: string, a: string | null, b: string | null, lotKey?: string) {
    const comparable = lotKey ? olderAllocated && newerAllocated : a !== null && b !== null;
    return <tr key={lotKey ?? label}>
      <th scope="row">{label}</th>
      <td>{lotKey && !olderAllocated ? "Non ventilé" : amount(a)}</td>
      <td>{lotKey && !newerAllocated ? "Non ventilé" : amount(b)}</td>
      <td>{comparable ? money(pennies(b ?? "0") - pennies(a ?? "0"), true) : "—"}</td>
    </tr>;
  }

  return <>
    <dl className="reference-totals history-summary">
      <div><dt>Écart du budget travaux HT</dt><dd>{budgetChange}</dd></div>
      <div><dt>Écart des honoraires HT</dt><dd>{feesChange}</dd></div>
    </dl>
    <p className="history-scroll-hint source-note">Faire défiler le tableau pour voir le détail des écarts.</p>
    <div className="settings-scroll" role="region" tabIndex={0} aria-label="Tableau des écarts" onKeyDown={event => {
      const region = event.currentTarget;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target !== region || region.scrollWidth <= region.clientWidth) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      region.scrollBy(event.key === "ArrowRight" ? 64 : -64, 0);
    }}>
      <table className="settings-table history-comparison">
        <thead><tr><th scope="col">Montants HT</th>
          <th scope="col">{older.name || "Avant"}<VersionDate version={older} /></th>
          <th scope="col">{newer.name || "Après"}<VersionDate version={newer} /></th><th scope="col">Écart</th>
        </tr></thead>
        <tbody>
          {line("Budget travaux", older.budget_ht, newer.budget_ht)}
          <tr><th scope="row">Honoraires</th><td>{feeLabel(older)}</td><td>{feeLabel(newer)}</td>
            <td>{feesChange}</td>
          </tr>
          {keys.map(key => line(lots.get(key)?.name ?? before.get(key)?.name ?? key,
            before.get(key)?.amount_ht ?? null, lots.get(key)?.amount_ht ?? null, key))}
          <tr><th scope="row">Motif</th><td>{older.comment || "—"}</td><td>{newer.comment || "—"}</td><td>—</td></tr>
        </tbody>
      </table>
    </div>
    {keys.length > 0 && (!olderAllocated || !newerAllocated) &&
      <p className="source-note">Les écarts par lot sont calculés lorsque les deux versions sont ventilées.</p>}
    {!keys.length && <p className="source-note">Aucun détail par lot enregistré.</p>}
  </>;
}

export function EstimateHistory({ projectId, login }: { projectId: string; login: string }) {
  const endpoint = `/api/projects/${projectId}/versions`;
  const [history, setHistory] = useState<HistoryData>();
  const [chosen, setChosen] = useState<string[]>([]);
  const [details, setDetails] = useState<Detail[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string>();
  const [restored, setRestored] = useState(false);
  const [name, setName] = useState("");
  const [notice, setNotice] = useState<string>();
  const pending = useRef<Restore | undefined>(undefined);
  const detailTitle = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async (cursor?: string, signal?: AbortSignal) => {
    setBusy(true);
    setError(undefined);
    try {
      const response = await fetch(endpoint + (cursor ? `?before=${encodeURIComponent(cursor)}` : ""), { signal });
      if (response.status === 401) { setError("session"); return; }
      if (!response.ok) throw new Error();
      const page: HistoryData = await response.json();
      setHistory(current => cursor && current ? { ...page, versions: [...current.versions, ...page.versions] } : page);
    } catch {
      if (!signal?.aborted) setError("Historique indisponible.");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [endpoint]);

  useEffect(() => {
    const controller = new AbortController();
    void load(undefined, controller.signal);
    return () => controller.abort();
  }, [load]);

  useEffect(() => {
    if (details.length) detailTitle.current?.focus();
  }, [details]);

  async function show(ids: string[]) {
    setBusy(true);
    setRestored(false);
    setNotice(undefined);
    setError(undefined);
    try {
      const versions = await Promise.all(ids.map(async id => {
        const response = await fetch(`${endpoint}/${id}`);
        if (!response.ok) throw new Error(response.status === 401 ? "session" : "Impossible de charger la version.");
        return await response.json() as Detail;
      }));
      setDetails(versions.sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : 1));
      setName(versions.length === 1 ? versions[0].name ?? "" : "");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Impossible de charger la version.");
    } finally {
      setBusy(false);
    }
  }

  async function saveName(event: FormEvent<HTMLFormElement>, version: Detail) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const response = await fetch(`${endpoint}/${version.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name.trim() || null }),
      });
      if (response.status === 401) { setError("session"); return; }
      if (!response.ok) throw new Error();
      const change: Pick<Version, "id" | "name"> = await response.json();
      setHistory(current => current ? { ...current, versions: current.versions.map(row => row.id === change.id ? { ...row, ...change } : row) } : current);
      setDetails(rows => rows.map(row => row.id === change.id ? { ...row, ...change } : row));
      setName(change.name ?? "");
      setNotice("Nom de la version enregistré.");
    } catch {
      setError("Impossible d’enregistrer le nom de la version.");
    } finally {
      setBusy(false);
    }
  }

  async function approve(version: Detail) {
    if (!history || busy) return;
    const previous = history.approved ?? null;
    const next = previous === version.id ? null : version.id;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const response = await fetch(`/api/projects/${projectId}/approved-version`, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version_id: next, expected_version_id: previous }),
      });
      if (response.status === 401) { setError("session"); return; }
      if (response.status === 409) {
        await load();
        setError("Le budget validé a changé. Vérifiez la référence avant de réessayer.");
        return;
      }
      if (!response.ok) throw new Error();
      const { approved }: { approved: string | null } = await response.json();
      setHistory(current => current ? { ...current, approved } : current);
      setNotice(approved ? "Budget validé enregistré." : "Budget validé retiré.");
    } catch {
      setError("Impossible d’enregistrer le budget validé.");
    } finally {
      setBusy(false);
    }
  }

  async function restore(version: Detail) {
    if (!history?.current || busy || history.current === version.id) return;
    if (!window.confirm("Restaurer cette estimation dans une nouvelle version courante ?")) return;
    const request = pending.current?.version_id === version.id && pending.current.base_version_id === history.current
      ? pending.current : { request_id: crypto.randomUUID(), base_version_id: history.current, version_id: version.id };
    pending.current = request;
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    try {
      const response = await fetch(`${endpoint}/restore`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
      });
      if (response.status === 401) { setError("session"); return; }
      if (response.status === 409) {
        pending.current = undefined;
        await load();
        setError("La version courante a changé. Vérifiez la dernière version avant de réessayer.");
        return;
      }
      if (!response.ok) throw new Error();
      const { version: saved }: { version: Version } = await response.json();
      setHistory(previous => previous ? { ...previous, current: saved.id,
        versions: [saved, ...previous.versions.filter(row => row.id !== saved.id)] } : previous);
      setRestored(true);
      setDetails([]);
      setChosen([]);
      pending.current = undefined;
    } catch {
      setError("Impossible de confirmer la restauration. Vous pouvez réessayer.");
    } finally {
      setBusy(false);
    }
  }

  const content = <>
    <h2 id="history-title">Historique des estimations</h2>
    {busy && !history && <p role="status">Chargement…</p>}
    {error === "session" ? <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>
      : error && <p role="alert">{error}</p>}
    {!history && error && error !== "session" && <button className="secondary" type="button" onClick={() => { void load(); }}>Réessayer</button>}
    {restored && <p role="status">Estimation restaurée dans une nouvelle version.</p>}
    {notice && <p role="status">{notice}</p>}
    {history && (history.versions.length === 0 ? <p>Aucune estimation enregistrée.</p> : <>
      {!history.before && history.versions.length === 1 && <p>Deux versions sont nécessaires pour comparer les estimations.</p>}
      {history.versions.length >= 2 && <div className="history-selection">
        <p id="history-compare-help">Sélectionnez deux versions pour les comparer.</p>
        <p role="status">{chosen.length}/2 sélectionnées</p>
      </div>}
      <div className="history-version-list">
        <table className="settings-table history-versions" role="table" aria-label="Versions enregistrées">
          <thead role="rowgroup"><tr role="row">
            <th scope="col">Version</th><th scope="col">Budget travaux HT</th>
            <th scope="col"><span className="visually-hidden">Détail</span></th>
            <th scope="col"><span className="visually-hidden">Comparaison</span></th>
          </tr></thead>
          <tbody role="rowgroup">{history.versions.map(row => {
            const status = row.id === history.initial ? "Initiale" : labels[row.target ?? ""] ?? "Version enregistrée";
            const label = row.name || status;
            const checked = chosen.includes(row.id);
            return <tr key={row.id} role="row">
              <th scope="row" role="rowheader" className="history-version-name"><strong>{label}</strong><VersionDate version={row} />
                {row.name && (row.id === history.initial || row.target) && <small className="history-current">{status}</small>}
                {row.id === history.current && <small className="history-current">Version courante</small>}
                {row.id === history.approved && <small className="history-current">Budget validé</small>}
              </th>
              <td role="cell" className="history-version-budget"><span aria-hidden="true">Budget travaux HT</span>{amount(row.budget_ht)}</td>
              <td role="cell" className="history-version-view"><button className="secondary" type="button" disabled={busy}
                onClick={() => { void show([row.id]); }}>Voir</button></td>
              <td role="cell" className="history-version-compare"><label className="history-select">
                <input type="checkbox" checked={checked}
                  aria-label={`Comparer ${label.toLowerCase()} du ${dateLabel(row)}`}
                  disabled={busy || (!checked && chosen.length === 2) || history.versions.length < 2}
                  onChange={() => setChosen(selected => checked ? selected.filter(id => id !== row.id) : [...selected, row.id])} />
                <span aria-hidden="true">Comparer</span>
              </label></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </>)}
    {details.length === 1 && <section className="history-detail" aria-labelledby="version-detail-title">
      <h2 id="version-detail-title" tabIndex={-1} ref={detailTitle}>{details[0].name || `Version du ${dateLabel(details[0])}`}</h2>
      <dl className="reference-totals">
        <div><dt>Surface utilisée</dt><dd>{details[0].area_m2} m²</dd></div>
        <div><dt>Budget travaux HT</dt><dd>{amount(details[0].budget_ht)}</dd></div>
        <div><dt>Honoraires HT</dt><dd>{feeLabel(details[0])}</dd></div>
      </dl>
      {details[0].lots.length > 0 && <ul className="history-lots">
        {details[0].lots.map(lot => <li key={lot.key}><span>{lot.name}</span><strong>{amount(lot.amount_ht)}</strong></li>)}
      </ul>}
      {details[0].comment && <p className="history-comment">{details[0].comment}</p>}
      <details className="estimate-sources">
        <summary>Renommer la version</summary>
        <form className="estimate-options" onSubmit={event => { void saveName(event, details[0]); }}>
          <label>Nom de la version<input value={name} maxLength={80} onChange={event => setName(event.target.value)} disabled={busy} /></label>
          <button type="submit" disabled={busy || name.trim() === (details[0].name ?? "")}>Enregistrer le nom</button>
        </form>
      </details>
      <div className="reference-actions">
        <button className="secondary" type="button" disabled={busy || !history} onClick={() => { void approve(details[0]); }}>
          {history?.approved === details[0].id ? "Retirer le budget validé" : "Marquer comme budget validé"}
        </button>
        {history?.current !== details[0].id && <button className="secondary" type="button" disabled={busy}
          onClick={() => { void restore(details[0]); }}>Restaurer cette version</button>}
      </div>
    </section>}
    {details.length === 2 && <section className="history-detail" aria-labelledby="compare-title">
      <h2 id="compare-title" tabIndex={-1} ref={detailTitle}>Comparaison des versions</h2>
      <ComparedVersions older={details[0]} newer={details[1]} />
    </section>}
  </>;

  return <section className="estimate-flow estimate-history workspace-stack" aria-labelledby="history-title">
    <WorkspaceScroll label="Versions de l’estimation">{content}</WorkspaceScroll>
    {history && history.versions.length > 0 && <footer className="workspace-footer">
      <div className="flow-actions">
        {history.before && <button type="button" className="secondary" disabled={busy}
          onClick={() => { void load(history.before ?? undefined); }}>Versions précédentes</button>}
        <button type="button" disabled={busy || chosen.length !== 2}
          aria-describedby={history.versions.length >= 2 ? "history-compare-help" : undefined}
          onClick={() => { void show(chosen); }}>Comparer les versions</button>
      </div>
    </footer>}
  </section>;
}
