"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { formatEstimateAmount } from "./estimate-amount";
import { ReferenceCard, ReferenceDetail, type Reference } from "./reference-detail";
import { ReferenceForm } from "./reference-form";
import { ReferenceWorkbook, type WorkbookConfirmation, type WorkbookPreview } from "./reference-workbook";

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
type ImportRow = Costs & {
  line: number; name: string; municipality: string | null; area_m2: string | null;
  initial_ht: string | null; duplicate: boolean; lot_costs: Record<string, Costs>;
};
type ImportPreview = { rows: ImportRow[]; errors: ImportError[]; lot_names: Record<string, string> };

const costLabels = {
  final_ht: "Coût final", quotes_ht: "Devis", retained_ht: "Budget retenu", initial_ht: "Estimation initiale",
};
const areaFormat = new Intl.NumberFormat("fr-FR");

function ImportCosts({ costs }: { costs: Costs & { initial_ht?: string | null } }) {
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
  return [!row.area_m2 && "Surface", row.final_ht == null && row.quotes_ht == null && row.retained_ht == null && "Budget HT"]
    .filter(Boolean);
}

function ReferencePreviewCard({ row, lotNames, checked, onToggle, busy }: {
  row: ImportRow; lotNames: Record<string, string>; checked: boolean; onToggle: () => void; busy: boolean;
}) {
  const lots = Object.entries(row.lot_costs);
  const missing = missingImportFields(row);
  const description = [row.municipality, row.area_m2 && `${areaFormat.format(Number(row.area_m2))} m²`, `Ligne ${row.line}`]
    .filter(Boolean).join(" · ");
  return <li className="import-preview-card">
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
  const [workbook, setWorkbook] = useState<WorkbookPreview>();
  const [selected, setSelected] = useState<number[]>([]);
  const [summary, setSummary] = useState<ImportSummary>();
  const [error, setError] = useState<string>();
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const importResult = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    onDirtyChange(busy);
    if (!busy) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [busy, onDirtyChange]);

  useEffect(() => { if (preview) previewHeading.current?.focus(); }, [preview]);
  useEffect(() => { if (summary) importResult.current?.focus(); }, [summary]);

  async function send(action: "preview" | "import", confirmation?: WorkbookConfirmation) {
    if (!file || busy || (action === "import" && !confirmation && !selected.length)) return;
    const format = file.name.split(".").pop()?.toLowerCase();
    setError(undefined);
    if (format !== "xlsx" && format !== "csv") { setError("Choisissez un fichier CSV ou Excel .xlsx."); return; }
    setOperation(action);
    const failure = action === "preview" ? "Analyse impossible. Le fichier reste sélectionné." : "Import impossible. Le fichier reste sélectionné.";
    const query = new URLSearchParams({ format });
    if (action === "preview") {
      query.set("preview", "true");
      if (format === "xlsx") query.set("workbook", "true");
    } else if (workbook && confirmation) {
      query.set("workbook", "true");
      query.set("file_check", workbook.file_check);
      for (const assignment of confirmation.assignments) query.append("assignment", assignment);
    }
    else for (const line of selected) query.append("line", String(line));
    try {
      const response = await fetch(`/api/references/import?${query}`, {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
      });
      if (response.status === 401) { setError("session"); return; }
      const payload = await response.json().catch(() => undefined);
      if (!response.ok) {
        setError(typeof payload?.detail === "string" ? payload.detail : failure);
        return;
      }
      if (action === "preview" && payload.workbook) {
        setWorkbook(payload);
      } else if (action === "preview") {
        const analyzed: ImportPreview = payload;
        setSelected(analyzed.rows.filter(row => !row.duplicate && !missingImportFields(row).length).map(row => row.line));
        setPreview(analyzed);
      }
      else { confirmation?.remember(); setSummary(payload); setPreview(undefined); setWorkbook(undefined); }
    } catch {
      setError(failure);
    } finally {
      setOperation(undefined);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send("preview");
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
    <form className="reference-import" method="post" onSubmit={submit}>
      <label className="reference-file-picker">Fichier CSV ou Excel (.xlsx)
        <input className="visually-hidden" type="file" accept=".csv,.xlsx" required disabled={busy}
          aria-label="Fichier CSV ou Excel (.xlsx)" onChange={event => {
            setFile(event.target.files?.[0]); setPreview(undefined); setWorkbook(undefined); setSelected([]); setSummary(undefined); setError(undefined);
          }} />
        <span className="reference-secondary" aria-hidden="true">Choisir un fichier</span>
      </label>
      {file && <span className="reference-file-name">{file.name}</span>}
      {!preview && !workbook && !summary && <button type="submit" disabled={!file || busy}>{operation === "preview" ? "Analyse en cours…" : "Analyser le fichier"}</button>}
    </form>
    {error === "session" ? <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>
      : error && <p role="alert">{error}</p>}
    {workbook && <ReferenceWorkbook key={workbook.file_check} result={workbook} busy={busy}
      onConfirm={confirmation => { void send("import", confirmation); }} />}
    {preview && <section className="reference-import-summary" aria-labelledby="import-preview-title">
      <h2 id="import-preview-title" tabIndex={-1} ref={previewHeading}>Aperçu avant import</h2>
      <p>{ready} {ready === 1 ? "référence à importer" : "références à importer"}
        {duplicates > 0 && ` · ${duplicates} ${duplicates === 1 ? "doublon" : "doublons"}`}
        {lines.size > 0 && ` · ${lines.size} ${lines.size === 1 ? "ligne à corriger" : "lignes à corriger"}`}
      </p>
      {preview.rows.length > 0 && <ul className="import-preview-list">
        {preview.rows.map(row => <ReferencePreviewCard key={row.line} row={row} lotNames={preview.lot_names} busy={busy}
          checked={selected.includes(row.line)} onToggle={() => setSelected(current => current.includes(row.line)
            ? current.filter(line => line !== row.line) : [...current, row.line])} />)}
      </ul>}
      {issueList}
      {preview.rows.length > duplicates && <button type="button" disabled={busy || ready === 0} onClick={() => { void send("import"); }}>
        {operation === "import" ? "Import en cours…" : `Importer ${ready} ${ready === 1 ? "référence" : "références"}`}
      </button>}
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
