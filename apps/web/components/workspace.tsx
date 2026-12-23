"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { announceSessionChange, observeSessionChanges } from "./session";

import { ProjectForm, type Project } from "./project-form";
import { WorkCriteriaForm } from "./work-criteria";
import { WorkLots } from "./work-lots";
import { InitialEstimate } from "./initial-estimate";
import { EstimateHistory } from "./estimate-history";
import { EstimateSettings } from "./estimate-settings";
import { EstimateSteps } from "./estimate-steps";
import { ReferenceLibrary, referencePath, type ReferenceView } from "./reference-library";
const number = new Intl.NumberFormat("fr-FR");
type Loaded = { projects: Project[] } | { project: Project } | { error: string };

export function Workspace({ projectId, create = false, work = false, lots = false, estimate = false, history = false, references, settings = false }: {
  projectId?: string; create?: boolean; work?: boolean; lots?: boolean; estimate?: boolean; history?: boolean; references?: ReferenceView; settings?: boolean;
}) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded>();
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [workReady, setWorkReady] = useState<boolean>();
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [revision, retry] = useState(0);
  const endpoint = projectId ? `/api/projects/${projectId}` : "/api/projects";
  const referencesOpen = Boolean(references);
  const standalone = referencesOpen || settings;
  const login = settings ? "/?next=%2Fparametres" : references ? `/?next=${encodeURIComponent(referencePath(references))}` : projectId ? `/?next=${encodeURIComponent(`/projets/${projectId}${work ? "/travaux" : lots ? "/lots" : estimate ? "/estimation" : history ? "/historique" : ""}`)}`
    : create ? "/?next=%2Fprojets%2Fnouveau" : "/";

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal, cache: "no-store" });
        if (response.status === 401) {
          window.location.replace(login);
          return;
        }
        if (response.status === 404) {
          setLoaded({ error: "Projet introuvable." });
          return;
        }
        if (!response.ok) throw new Error();
        const data = await response.json();
        setLoaded(projectId ? { project: data } : { projects: data });
      } catch {
        if (!controller.signal.aborted) setLoaded({ error: "Impossible de charger les projets." });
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
      setLoaded(undefined);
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
      {!projectId && !create && loaded && "projects" in loaded &&
        <Link className="action" href="/projets/nouveau">Nouveau projet</Link>}
      {!standalone && !loaded && <p role="status">Chargement…</p>}
      {loaded && "error" in loaded && <>
        <p role="alert">{loaded.error}</p>
        <button className="secondary" onClick={() => { setLoaded(undefined); retry(revision + 1); }}>Réessayer</button>
      </>}
      {loaded && "projects" in loaded && (create
        ? <div className="estimate-flow">
            <EstimateSteps active="project" />
            <h1>Nouvelle estimation</h1>
            <p className="flow-caption">Étape 1 sur 4 · Informations du projet</p>
            <ProjectForm login={login} onSaved={(project) => window.location.replace(`/projets/${project.id}/travaux`)} />
          </div>
        : loaded.projects.length ? <ul className="project-list">
            {loaded.projects.map((project) => <li key={project.id}>
              <Link href={`/projets/${project.id}`}><strong>{project.name}</strong>
                <span>{project.address} · {number.format(Number(project.area_m2))} m²</span>
              </Link>
            </li>)}
          </ul> : <p>Aucun projet enregistré.</p>)}
      {loaded && "project" in loaded && <div className="estimate-flow">
        {!history && loaded.project.estimate?.status === "draft" && <EstimateSteps
          active={estimate ? "estimate" : lots ? "lots" : work ? "work" : "project"} projectId={loaded.project.id}
          saving={unsaved}
          workComplete={workReady ?? Boolean(loaded.project.estimate.work_type && loaded.project.estimate.finish_level
            && loaded.project.estimate.initial_condition)}
        />}
        {history ? <EstimateHistory projectId={loaded.project.id} name={loaded.project.name} login={login} /> : estimate ? <InitialEstimate projectId={loaded.project.id} projectArea={loaded.project.area_m2} login={login} onDirtyChange={setUnsaved} /> : lots ? (
          <WorkLots projectId={loaded.project.id} projectName={loaded.project.name} login={login} onDirtyChange={setUnsaved} />
        ) : work ? (
          loaded.project.estimate?.status === "draft" ? <>
            <h1>Décrire les travaux</h1>
            <p className="flow-caption">Étape 2 sur 4 · {loaded.project.name}</p>
            <WorkCriteriaForm key={loaded.project.id} projectId={loaded.project.id}
              initial={loaded.project.estimate} login={login} onDirtyChange={setUnsaved} onSaved={setWorkReady} />
          </> : <p role="alert">Aucun brouillon de travaux disponible.</p>
        ) : <>
          <h1>{loaded.project.name}</h1>
          <p className="flow-caption">Étape 1 sur 4 · Informations du projet</p>
          {loaded.project.estimate?.status === "draft" && <p className="draft-label">Brouillon</p>}
          <a className="reference-back" href={`/projets/${loaded.project.id}/historique`}>Historique des estimations</a>
          <ProjectForm key={loaded.project.id} project={loaded.project} login={login}
            onSaved={(saved) => setLoaded({ project: { ...loaded.project, ...saved } })} onDirtyChange={setUnsaved} />
        </>}
      </div>}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </main>
  </div>;
}
