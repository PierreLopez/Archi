"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { announceSessionChange, observeSessionChanges } from "./session";

import { ProjectForm, type Project } from "./project-form";
import { WorkCriteriaForm } from "./work-criteria";
import { InitialEstimate } from "./initial-estimate";
const number = new Intl.NumberFormat("fr-FR");
type Loaded = { projects: Project[] } | { project: Project } | { error: string };

export function Workspace({ projectId, create = false, work = false, estimate = false }: {
  projectId?: string; create?: boolean; work?: boolean; estimate?: boolean;
}) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded>();
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [revision, retry] = useState(0);
  const endpoint = projectId ? `/api/projects/${projectId}` : "/api/projects";
  const login = projectId ? `/?next=${encodeURIComponent(`/projets/${projectId}${work ? "/travaux" : estimate ? "/estimation" : ""}`)}`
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
    void read();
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
  }, [endpoint, login, projectId, revision]);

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
      <nav aria-label="Navigation principale">
        {/* A document navigation lets the browser warn if autosave hasn't finished. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/projets" aria-current={projectId || create ? undefined : "page"}>Projets</a>
      </nav>
      <button className="secondary" disabled={busy} onClick={signOut}>Se déconnecter</button>
    </aside>
    <main className="work-content">
      <h1>{create ? "Nouveau projet" : loaded && "project" in loaded ? loaded.project.name : projectId ? "Projet" : "Projets"}</h1>
      {!projectId && !create && loaded && "projects" in loaded &&
        <Link className="action" href="/projets/nouveau">Nouveau projet</Link>}
      {!loaded && <p role="status">Chargement…</p>}
      {loaded && "error" in loaded && <>
        <p role="alert">{loaded.error}</p>
        <button className="secondary" onClick={() => { setLoaded(undefined); retry(revision + 1); }}>Réessayer</button>
      </>}
      {loaded && "projects" in loaded && (create
        ? <><p>Renseignez les informations du projet pour créer son brouillon d’estimation.</p>
            <ProjectForm login={login} onSaved={(project) => window.location.replace(`/projets/${project.id}`)} />
          </>
        : loaded.projects.length ? <ul className="project-list">
            {loaded.projects.map((project) => <li key={project.id}>
              <Link href={`/projets/${project.id}`}><strong>{project.name}</strong>
                <span>{project.address} · {number.format(Number(project.area_m2))} m²</span>
              </Link>
            </li>)}
          </ul> : <p>Aucun projet enregistré.</p>)}
      {loaded && "project" in loaded && <>
        {loaded.project.estimate?.status === "draft" && <p className="draft-label">Brouillon</p>}
        {loaded.project.estimate?.status === "draft" && <nav className="draft-steps" aria-label="Étapes du brouillon">
          {/* Document navigation preserves the unsaved-changes warning. */}
          <a href={`/projets/${loaded.project.id}`} aria-current={!work && !estimate ? "step" : undefined}>Projet</a>
          <a href={`/projets/${loaded.project.id}/travaux`} aria-current={work ? "step" : undefined}>Travaux</a>
          <a href={`/projets/${loaded.project.id}/estimation`} aria-current={estimate ? "step" : undefined}>Estimation</a>
        </nav>}
        {estimate ? <InitialEstimate projectId={loaded.project.id} login={login} /> : work ? (
          loaded.project.estimate?.status === "draft" ? <>
            <h2>Décrire les travaux</h2>
            <p>Les choix sont enregistrés automatiquement dans le brouillon.</p>
            <WorkCriteriaForm key={loaded.project.id} projectId={loaded.project.id}
              initial={loaded.project.estimate} login={login} onDirtyChange={setUnsaved} />
          </> : <p role="alert">Aucun brouillon de travaux disponible.</p>
        ) : <>
          <h2>Informations du projet</h2>
          <p>Les modifications valides sont enregistrées automatiquement.</p>
          <ProjectForm key={loaded.project.id} project={loaded.project} login={login}
            onSaved={(saved) => setLoaded({ project: { ...loaded.project, ...saved } })} onDirtyChange={setUnsaved} />
        </>}
      </>}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </main>
  </div>;
}
