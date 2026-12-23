"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { announceSessionChange, observeSessionChanges } from "./session";

import { ProjectForm } from "./project-form";
import { ProjectDetail, projectPaths, type ProjectRecord, type ProjectView } from "./project-detail";
import { ProjectList, type ProjectSummary } from "./project-list";
import { EstimateSettings } from "./estimate-settings";
import { EstimateSteps } from "./estimate-steps";
import { ReferenceLibrary, referencePath, type ReferenceView } from "./reference-library";
type Loaded = { projects: ProjectSummary[] } | { project: ProjectRecord } | { error: string; retryable: boolean };

export function Workspace({ projectId, projectView = "overview", create = false, references, settings = false }: {
  projectId?: string; projectView?: ProjectView; create?: boolean; references?: ReferenceView; settings?: boolean;
}) {
  const router = useRouter();
  const [request, setRequest] = useState<{ endpoint: string; data: Loaded }>();
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [revision, retry] = useState(0);
  const endpoint = projectId ? `/api/projects/${projectId}${projectView === "overview" ? "/overview" : ""}` : "/api/projects";
  const loaded = request?.endpoint === endpoint ? request.data : undefined;
  const referencesOpen = Boolean(references);
  const standalone = referencesOpen || settings;
  const login = settings ? "/?next=%2Fparametres" : references ? `/?next=${encodeURIComponent(referencePath(references))}` : projectId ? `/?next=${encodeURIComponent(`/projets/${projectId}${projectPaths[projectView]}`)}`
    : create ? "/?next=%2Fprojets%2Fnouveau" : "/";

  useEffect(() => {
    const controller = new AbortController();
    function show(data: Loaded) {
      if (!controller.signal.aborted) setRequest({ endpoint, data });
    }
    async function read() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          window.location.replace(login);
          return;
        }
        if (response.status === 404) {
          show({ error: "Projet introuvable.", retryable: false });
          return;
        }
        if (!response.ok) throw new Error();
        const data = await response.json();
        show(projectId ? { project: data } : { projects: data });
      } catch {
        show({
          error: projectId ? "Impossible de charger le projet." : "Impossible de charger les projets.",
          retryable: true,
        });
      }
    }
    if (!standalone) void read();
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    const stopObserving = observeSessionChanges(() => window.location.reload());
    window.addEventListener("pageshow", restore);
    return () => {
      controller.abort();
      stopObserving();
      window.removeEventListener("pageshow", restore);
    };
  }, [endpoint, login, projectId, standalone, revision]);

  async function signOut() {
    if (unsaved && !window.confirm("Des modifications ne sont pas enregistrées. Voulez-vous vous déconnecter quand même ?")) return;
    setBusy(true);
    try {
      const result = await fetch("/api/auth/sign-out", { method: "POST" });
      if (!result.ok) throw new Error();
      announceSessionChange();
      setRequest(undefined);
      router.replace("/");
    } catch {
      setNotice({ text: "Déconnexion impossible. Réessayez.", error: true });
      setBusy(false);
    }
  }

  return <div className="workspace">
    <aside className="sidebar">
      <span className="brand">Archi</span>
      <nav className="workspace-nav" aria-label="Navigation principale">
        {/* A document navigation lets the browser warn if autosave hasn't finished. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/projets" className="project-nav" data-section-active={!standalone || undefined}
          aria-current={projectId || create || standalone ? undefined : "page"}>
          <span className="folder-icon" aria-hidden="true" />Projets
        </a>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/references" className="project-nav" data-section-active={referencesOpen || undefined}
          aria-current={referencesOpen ? "page" : undefined}>
          <span className="reference-icon" aria-hidden="true" />Références
        </a>
        <a href="/parametres" className="project-nav" data-section-active={settings || undefined}
          aria-current={settings ? "page" : undefined}>Paramètres</a>
      </nav>
      <button className="secondary" disabled={busy} onClick={signOut}>Se déconnecter</button>
    </aside>
    <main className="work-content">
      {references && <ReferenceLibrary view={references} login={login} onDirtyChange={setUnsaved} />}
      {settings && <EstimateSettings login={login} onDirtyChange={setUnsaved} />}
      {!standalone && !projectId && !create && <h1>Projets</h1>}
      {!standalone && !loaded && <p role="status">Chargement…</p>}
      {loaded && "error" in loaded && <>
        <p role="alert">{loaded.error}</p>
        {loaded.retryable && <button className="secondary" onClick={() => { setRequest(undefined); retry(revision + 1); }}>Réessayer</button>}
        {projectId && <p><Link href="/projets">← Retour aux projets</Link></p>}
      </>}
      {loaded && "projects" in loaded && (create
        ? <div className="estimate-flow">
            <EstimateSteps active="project" />
            <h1>Nouvelle estimation</h1>
            <p className="flow-caption">Étape 1 sur 4 · Informations du projet</p>
            <ProjectForm login={login} onSaved={(project) => window.location.replace(`/projets/${project.id}/travaux`)} />
          </div>
        : <ProjectList initialProjects={loaded.projects} login={login} />)}
      {loaded && "project" in loaded && <ProjectDetail key={loaded.project.id} project={loaded.project} view={projectView}
        login={login} saving={unsaved} onDirtyChange={setUnsaved}
        onSaved={saved => setRequest({ endpoint, data: { project: { ...loaded.project, ...saved } } })} />}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </main>
  </div>;
}
