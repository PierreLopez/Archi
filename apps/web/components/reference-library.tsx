"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { ReferenceCard, ReferenceDetail, type Reference } from "./reference-detail";
import { ReferenceForm } from "./reference-form";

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

type ImportSummary = { created: number; duplicates: number; errors: { line: number; column: string; message: string }[] };

function ReferenceImport({ login, onDirtyChange }: { login: string; onDirtyChange: (dirty: boolean) => void }) {
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<ImportSummary>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    onDirtyChange(busy);
    if (!busy) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [busy, onDirtyChange]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file) return;
    const format = file.name.split(".").pop()?.toLowerCase();
    setSummary(undefined);
    setError(undefined);
    if (format !== "xlsx" && format !== "csv") { setError("Choisissez un fichier CSV ou Excel .xlsx."); return; }
    setBusy(true);
    try {
      const response = await fetch(`/api/references/import?format=${format}`, {
        method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file,
      });
      if (response.status === 401) { setError("session"); return; }
      const payload = await response.json().catch(() => undefined);
      if (!response.ok) {
        setError(typeof payload?.detail === "string" ? payload.detail : "Import impossible. Le fichier reste sélectionné.");
        return;
      }
      setSummary(payload);
    } catch {
      setError("Import impossible. Le fichier reste sélectionné.");
    } finally {
      setBusy(false);
    }
  }

  const lines = new Map<number, string[]>();
  for (const issue of summary?.errors ?? []) {
    const problem = issue.column ? `${issue.column} · ${issue.message}` : issue.message;
    lines.set(issue.line, [...(lines.get(issue.line) ?? []), problem]);
  }

  return <>
    <h1>Importer des chantiers</h1>
    <p><a href="/api/references/template" download>Télécharger le modèle CSV</a></p>
    <form className="reference-import" method="post" onSubmit={submit}>
      <label className="reference-file-picker">Fichier CSV ou Excel (.xlsx)
        <input className="visually-hidden" type="file" accept=".csv,.xlsx" required disabled={busy}
          aria-label="Fichier CSV ou Excel (.xlsx)" onChange={event => {
            setFile(event.target.files?.[0]); setSummary(undefined); setError(undefined);
          }} />
        <span className="reference-secondary" aria-hidden="true">Choisir un fichier</span>
      </label>
      {file && <span className="reference-file-name">{file.name}</span>}
      <button type="submit" disabled={!file || busy}>{busy ? "Import en cours…" : "Importer"}</button>
    </form>
    {error === "session" ? <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>
      : error && <p role="alert">{error}</p>}
    {summary && <div className="reference-import-summary">
      <p role="status">
        {summary.created} {summary.created === 1 ? "référence importée" : "références importées"}
        {summary.duplicates > 0 && ` · ${summary.duplicates} ${summary.duplicates === 1 ? "doublon ignoré" : "doublons ignorés"}`}
        {lines.size > 0 && ` · ${lines.size} ${lines.size === 1 ? "ligne à corriger" : "lignes à corriger"}`}
      </p>
      {lines.size > 0 && <ul className="reference-import-errors">
        {[...lines].map(([line, issues]) => <li key={line}><strong>Ligne {line}</strong> · {issues.join(" · ")}</li>)}
      </ul>}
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
