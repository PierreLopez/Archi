"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatEstimateAmount } from "./estimate-amount";
import { ReferenceCard, ReferenceDetail, type Reference } from "./reference-detail";
import { ReferenceForm } from "./reference-form";
import { ImportReferenceEditor, type ImportReference } from "./reference-import-editor";

export type ReferenceView = { view: "list" | "create" | "import" } | { view: "detail"; id: string };

export function referencePath(view: ReferenceView) {
  switch (view.view) {
    case "create": return "/references/nouveau";
    case "import": return "/references/importer";
    case "detail": return `/references/${view.id}`;
    case "list": return "/references";
  }
}

function ReferenceList({ login }: { login: string }) {
  const [results, setResults] = useState<{ references: Reference[]; next: number | null }>();
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(`/api/references?page=${page}`, { signal: controller.signal, cache: "no-store" });
        if (response.status === 401) { window.location.replace(login); return; }
        if (!response.ok) throw new Error();
        setResults(await response.json());
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void read();
    return () => controller.abort();
  }, [page, retry, login]);

  function go(to: number) {
    setResults(undefined);
    setError(false);
    setPage(to);
  }

  return <>
    <h1>Chantiers de référence</h1>
    <div className="reference-actions">
      <Link className="action" href="/references/nouveau">Nouveau chantier</Link>
      <Link className="reference-secondary" href="/references/importer">Importer un fichier</Link>
    </div>
    {!results && !error && <p role="status">Chargement…</p>}
    {error && <>
      <p role="alert">Impossible de charger les références.</p>
      <button type="button" className="secondary" onClick={() => { setError(false); setRetry(retry + 1); }}>Réessayer</button>
    </>}
    {results && (results.references.length > 0 ?
      <ul className="reference-cards">{results.references.map(reference => <ReferenceCard key={reference.id} reference={reference} />)}</ul>
      : <p>Aucun chantier de référence.</p>)}
    {results && (page > 1 || results.next) && <nav className="reference-actions" aria-label="Pagination des références">
      {page > 1 && <button className="secondary" onClick={() => go(page - 1)}>Page précédente</button>}
      {results.next && <button className="secondary" onClick={() => go(page + 1)}>Page suivante</button>}
    </nav>}
  </>;
}

type ImportError = { line: number; column: string; message: string };
type ImportSummary = { created: number; duplicates: number; errors: ImportError[] };
type Costs = { retained_ht: string | null; quotes_ht: string | null; final_ht: string | null };
type ImportRow = ImportReference & { line: number; duplicate: boolean };
type ImportPreview = { rows: ImportRow[]; errors: ImportError[]; lot_names: Record<string, string> };

const costLabels = {
  final_ht: "Coût final", quotes_ht: "Devis", retained_ht: "Budget retenu", initial_ht: "Estimation initiale",
};
const areaFormat = new Intl.NumberFormat("fr-FR");

function ImportCosts({ costs }: { costs: Partial<Costs> & { initial_ht?: string | null } }) {
  const entries = (Object.keys(costLabels) as (keyof typeof costLabels)[]).flatMap(key => {
    const value = costs[key];
    return value == null ? [] : [{ key, value }];
  });
  return entries.length > 0 && <dl className="reference-totals">
    {entries.map(({ key, value }) => <div key={key}>
      <dt>{costLabels[key]} HT</dt><dd>{formatEstimateAmount(value)}</dd>
    </div>)}
  </dl>;
}

function missingImportFields(row: ImportRow) {
  return [
    !row.area_m2 && "Surface", !row.work_type && "Type de travaux", !row.finish_level && "Gamme",
    !row.initial_condition && "État initial", !row.municipality && "Commune", !row.department && "Département",
    row.final_ht == null && row.quotes_ht == null && row.retained_ht == null && "Budget HT",
  ].filter(Boolean);
}

function ReferencePreviewCard({ row, lotNames, checked, onToggle, onChange, busy }: {
  row: ImportRow; lotNames: Record<string, string>; checked: boolean; onToggle: () => void;
  onChange: (patch: Partial<ImportReference>) => void; busy: boolean;
}) {
  const lots = Object.entries(row.lot_costs);
  const missing = missingImportFields(row);
  const description = [row.municipality, row.area_m2 && `${areaFormat.format(Number(row.area_m2))} m²`, `Ligne ${row.line}`]
    .filter(Boolean).join(" · ");
  return <li className="import-preview-card" data-line={row.line}>
    <div className="import-preview-heading">
      <div>
        <h3>{row.name}</h3><span>{description}</span>
        {!row.duplicate && <label className="import-inclusion">
          <input type="checkbox" aria-label={`Inclure ${row.name}, ligne ${row.line}`} checked={checked} disabled={busy}
            onChange={onToggle} /> Inclure dans l’import
        </label>}
      </div>
      <span className="import-preview-state" data-state={row.duplicate ? "duplicate" : missing.length ? "partial" : "ready"}>
        {row.duplicate ? "Doublon" : missing.length ? "À compléter" : "Prêt"}
      </span>
    </div>
    <ImportCosts costs={row} />
    {missing.length > 0 && <p className="fee-hint">{missing.join(" · ")} à renseigner</p>}
    {!row.duplicate && <ImportReferenceEditor value={row} lotNames={lotNames} disabled={busy} onChange={onChange} />}
    {lots.length > 0 && <details className="import-lot-details">
      <summary>{lots.length} {lots.length === 1 ? "lot renseigné" : "lots renseignés"}</summary>
      <ul>{lots.map(([key, costs]) => <li key={key}><strong>{lotNames[key] ?? key}</strong><ImportCosts costs={costs} /></li>)}</ul>
    </details>}
  </li>;
}

function ReferenceImport({ login, onDirtyChange }: { login: string; onDirtyChange: (dirty: boolean) => void }) {
  const [file, setFile] = useState<File>();
  const [operation, setOperation] = useState<"preview" | "import">();
  const busy = operation !== undefined;
  const [preview, setPreview] = useState<ImportPreview>();
  const [selected, setSelected] = useState<number[]>([]);
  const [editedLines, setEditedLines] = useState<number[]>([]);
  const [selectionChanged, setSelectionChanged] = useState(false);
  const edited = editedLines.length > 0;
  const [summary, setSummary] = useState<ImportSummary>();
  const [error, setError] = useState<string>();
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const importResult = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    onDirtyChange(busy || edited || selectionChanged);
    if (!busy && !edited && !selectionChanged) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [busy, edited, selectionChanged, onDirtyChange]);

  const hasPreview = Boolean(preview);
  useEffect(() => { if (hasPreview) previewHeading.current?.focus(); }, [hasPreview]);
  useEffect(() => { if (summary) importResult.current?.focus(); }, [summary]);

  async function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy) return;
    const format = file.name.split(".").pop()?.toLowerCase();
    setError(undefined);
    if (format !== "xlsx" && format !== "csv") { setError("Choisissez un fichier CSV ou Excel .xlsx."); return; }
    setOperation("preview");
    try {
      const response = await fetch(`/api/references/import?${new URLSearchParams({ format, preview: "true" })}`, {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
      });
      if (response.status === 401) { setError("session"); return; }
      const payload = await response.json().catch(() => undefined);
      if (!response.ok) { setError(typeof payload?.detail === "string" ? payload.detail : "Analyse impossible. Le fichier reste sélectionné."); return; }
      const analyzed: ImportPreview = payload;
      setSelected(analyzed.rows.filter(row => !row.duplicate && !missingImportFields(row).length).map(row => row.line));
      setPreview(analyzed);
    } catch {
      setError("Analyse impossible. Le fichier reste sélectionné.");
    } finally {
      setOperation(undefined);
    }
  }

  function updateRow(line: number, patch: Partial<ImportReference>) {
    setPreview(current => current && ({ ...current, rows: current.rows.map(row => row.line === line ? { ...row, ...patch } : row) }));
    setEditedLines(current => current.includes(line) ? current : [...current, line]);
    setSelected(current => current.includes(line) ? current : [...current, line]);
  }

  async function commit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview || busy || !selected.length) return;
    for (const card of event.currentTarget.querySelectorAll<HTMLElement>(".import-preview-card")) {
      if (!selected.includes(Number(card.dataset.line))) continue;
      for (const field of card.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")) {
        if (field.willValidate && !field.validity.valid) {
          let details = field.closest("details");
          while (details) { details.open = true; details = details.parentElement?.closest("details") ?? null; }
          field.reportValidity();
          return;
        }
      }
    }
    if (editedLines.some(line => !selected.includes(line)) &&
        !window.confirm("Les modifications des chantiers décochés seront perdues. Continuer l’import ?")) return;
    const references = preview.rows.filter(row => selected.includes(row.line)).map(row =>
      Object.fromEntries(Object.entries(row).filter(([key]) => key !== "line" && key !== "duplicate")));
    setOperation("import");
    setError(undefined);
    try {
      const response = await fetch("/api/references/import/commit", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ references }),
      });
      if (response.status === 401) { setError("session"); return; }
      const payload = await response.json().catch(() => undefined);
      if (!response.ok) {
        setError(response.status === 422 ? "Vérifiez les données des chantiers sélectionnés." : "Import impossible. Votre saisie reste disponible.");
        return;
      }
      setSummary({ ...payload, errors: preview.errors });
      setEditedLines([]);
      setSelectionChanged(false);
      setPreview(undefined);
    } catch {
      setError("Import impossible. Votre saisie reste disponible.");
    } finally {
      setOperation(undefined);
    }
  }

  const duplicates = preview?.rows.filter(row => row.duplicate).length ?? 0;
  const ready = selected.length;
  const lines = new Map<number, string[]>();
  for (const issue of summary?.errors ?? preview?.errors ?? []) {
    const problem = issue.column ? `${issue.column} · ${issue.message}` : issue.message;
    lines.set(issue.line, [...(lines.get(issue.line) ?? []), problem]);
  }
  const issueList = lines.size > 0 && <ul className="reference-import-errors">
    {[...lines].map(([line, issues]) => <li key={line}><strong>Ligne {line}</strong> · {issues.join(" · ")}</li>)}
  </ul>;

  return <>
    <h1>Importer des chantiers</h1>
    <p><a href="/api/references/template" download>Télécharger le modèle CSV</a></p>
    <form className="reference-import" method="post" onSubmit={analyze}>
      <label className="reference-file-picker">Fichier CSV ou Excel (.xlsx)
        <input className="visually-hidden" type="file" accept=".csv,.xlsx" required disabled={busy}
          aria-label="Fichier CSV ou Excel (.xlsx)" onChange={event => {
            if ((edited || selectionChanged) && !window.confirm("Changer de fichier effacera les modifications de cet aperçu. Continuer ?")) {
              event.target.value = "";
              return;
            }
            setFile(event.target.files?.[0]); setPreview(undefined); setSelected([]); setSummary(undefined); setError(undefined); setEditedLines([]); setSelectionChanged(false);
          }} />
        <span className="reference-secondary" aria-hidden="true">Choisir un fichier</span>
      </label>
      {file && <span className="reference-file-name">{file.name}</span>}
      {!preview && !summary && <button type="submit" disabled={!file || busy}>{operation === "preview" ? "Analyse en cours…" : "Analyser le fichier"}</button>}
    </form>
    {error === "session" ? <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>
      : error && <p role="alert">{error}</p>}
    {preview && <section className="reference-import-summary" aria-labelledby="import-preview-title">
      <h2 id="import-preview-title" tabIndex={-1} ref={previewHeading}>Aperçu avant import</h2>
      <p>{ready} {ready === 1 ? "référence à importer" : "références à importer"}
        {duplicates > 0 && ` · ${duplicates} ${duplicates === 1 ? "doublon" : "doublons"}`}
        {lines.size > 0 && ` · ${lines.size} ${lines.size === 1 ? "ligne à corriger" : "lignes à corriger"}`}
      </p>
      <p>Complétez les informations manquantes avant l’import. Vous pouvez aussi importer un chantier incomplet, qui sera moins utile aux comparaisons.</p>
      <form method="post" noValidate onSubmit={commit}>
      {preview.rows.length > 0 && <ul className="import-preview-list">
        {preview.rows.map(row => <ReferencePreviewCard key={row.line} row={row} lotNames={preview.lot_names} busy={busy}
          onChange={patch => updateRow(row.line, patch)} checked={selected.includes(row.line)} onToggle={() => {
            setSelectionChanged(true);
            setSelected(current => current.includes(row.line) ? current.filter(line => line !== row.line) : [...current, row.line]);
          }} />)}
      </ul>}
      {issueList}
      {preview.rows.length > duplicates && <button type="submit" disabled={busy || ready === 0}>
        {operation === "import" ? "Import en cours…" : `Importer ${ready} ${ready === 1 ? "référence" : "références"}`}
      </button>}
      </form>
    </section>}
    {summary && <div className="reference-import-summary">
      <p role="status" tabIndex={-1} ref={importResult}>
        {summary.created} {summary.created === 1 ? "référence importée" : "références importées"}
        {summary.duplicates > 0 && ` · ${summary.duplicates} ${summary.duplicates === 1 ? "doublon ignoré" : "doublons ignorés"}`}
        {lines.size > 0 && ` · ${lines.size} ${lines.size === 1 ? "ligne à corriger" : "lignes à corriger"}`}
      </p>
      {issueList}
      <Link href="/references">Voir les références</Link>
    </div>}
  </>;
}

export function ReferenceLibrary({ view, login, onDirtyChange }: {
  view: ReferenceView; login: string; onDirtyChange: (dirty: boolean) => void;
}) {
  if (view.view === "list") return <ReferenceList login={login} />;
  return <>
    {/* Keep document navigation so an unsaved reference triggers the browser warning. */}
    {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
    <a className="reference-back" href="/references">← Toutes les références</a>
    {view.view === "create" && <ReferenceForm login={login} onDirtyChange={onDirtyChange} />}
    {view.view === "import" && <ReferenceImport login={login} onDirtyChange={onDirtyChange} />}
    {view.view === "detail" && <ReferenceDetail id={view.id} login={login} />}
  </>;
}
