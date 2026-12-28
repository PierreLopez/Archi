"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSelectedLayoutSegment } from "next/navigation";
import { announceSessionChange, observeSessionChanges } from "./session";

import { ProjectForm } from "./project-form";
import { ProjectDetail, projectPaths, type ProjectRecord, type ProjectView } from "./project-detail";
import { ProjectList, type ProjectSummary } from "./project-list";
import { EstimateSettings } from "./estimate-settings";
import { EstimateSteps } from "./estimate-steps";
import { ReferenceLibrary, referencePath, type ReferenceView } from "./reference-library";
import { WorkspaceNavigation } from "./workspace-navigation";
import { useNavigationGuard } from "./navigation-guard";

const projectViews: Record<string, ProjectView> = {
  informations: "information", travaux: "work", lots: "lots", estimation: "estimate", historique: "history",
};

type LoadError = { endpoint: string; message: string; retryable: boolean };

export function Workspace({ projectId, children, create = false, references, settings = false }: {
  projectId?: string; children?: ReactNode; create?: boolean; references?: ReferenceView; settings?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const projectView = projectViews[useSelectedLayoutSegment() ?? ""] ?? "overview";
  const [project, setProject] = useState<ProjectRecord>();
  const [projects, setProjects] = useState<ProjectSummary[]>();
  const [overviewReady, setOverviewReady] = useState(false);
  const [error, setError] = useState<LoadError>();
  const [busy, setBusy] = useState(false);
  const [dirtyPath, setDirtyPath] = useState<string>();
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [revision, retry] = useState(0);
  const activePath = useRef(pathname);
  const unsaved = dirtyPath === pathname;
  useLayoutEffect(() => {
    activePath.current = pathname;
    setDirtyPath(current => current === pathname ? current : undefined);
  }, [pathname]);
  const setUnsaved = useCallback((dirty: boolean) => {
    if (activePath.current === pathname) setDirtyPath(dirty ? pathname : undefined);
  }, [pathname]);
  const confirmNavigation = useNavigationGuard(unsaved);
  const overview = Boolean(projectId && projectView === "overview");
  const referencesOpen = Boolean(references);
  const standalone = referencesOpen || settings;
  const endpoint = standalone || busy ? null : !projectId ? "/api/projects"
    : overview ? `/api/projects/${projectId}/overview` : project ? null : `/api/projects/${projectId}`;
  const loadError = error?.endpoint === endpoint ? error : undefined;
  const login = settings ? "/?next=%2Fparametres" : references ? `/?next=${encodeURIComponent(referencePath(references))}` : projectId ? `/?next=${encodeURIComponent(`/projets/${projectId}${projectPaths[projectView]}`)}`
    : create ? "/?next=%2Fprojets%2Fnouveau" : "/";

  useEffect(() => {
    if (!overview) setOverviewReady(false);
    if (!endpoint) return;
    const controller = new AbortController();
    setError(undefined);
    async function read(url: string) {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          setProject(undefined);
          window.location.replace(login);
          return;
        }
        if (response.status === 404) {
          setProject(undefined);
          setError({ endpoint: url, message: "Projet introuvable.", retryable: false });
          return;
        }
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (projectId) {
          setProject(data);
          if (overview) setOverviewReady(true);
        } else {
          setProjects(data);
        }
      } catch {
        if (!controller.signal.aborted) setError({
          endpoint: url,
          message: projectId ? "Impossible de charger le projet." : "Impossible de charger les projets.",
          retryable: true,
        });
      }
    }
    void read(endpoint);
    return () => controller.abort();
  }, [endpoint, login, overview, projectId, revision]);

  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    const stopObserving = observeSessionChanges(() => {
      setProject(undefined);
      setProjects(undefined);
      window.location.reload();
    });
    window.addEventListener("pageshow", restore);
    return () => {
      stopObserving();
      window.removeEventListener("pageshow", restore);
    };
  }, []);

  async function signOut() {
    if (unsaved && !window.confirm("Des modifications ne sont pas enregistrées. Voulez-vous vous déconnecter quand même ?")) return;
    setBusy(true);
    try {
      const result = await fetch("/api/auth/sign-out", { method: "POST" });
      if (!result.ok) throw new Error();
      announceSessionChange();
      setProject(undefined);
      setProjects(undefined);
      router.replace("/");
    } catch {
      setNotice({ text: "Déconnexion impossible. Réessayez.", error: true });
      setBusy(false);
    }
  }

  const loading = !standalone && !loadError && (projectId ? !project || (overview && !overviewReady) : !projects);
  const feedback = <>
    {loading && <p role="status">Chargement…</p>}
    {loadError && <>
      <p role="alert">{loadError.message}</p>
      {loadError.retryable && <button className="secondary" onClick={() => retry(revision + 1)}>Réessayer</button>}
      {projectId && !project && <p><Link href="/projets">← Retour aux projets</Link></p>}
    </>}
  </>;

  return <div className="workspace">
    <WorkspaceNavigation section={settings ? "settings" : referencesOpen ? "references" : "projects"}
      atRoot={!projectId && !create && (!references || references.view === "list")} signingOut={busy} onSignOut={signOut}
      confirmNavigation={confirmNavigation} />
    <main className="work-content">
      {references && <ReferenceLibrary view={references} login={login} onDirtyChange={setUnsaved} />}
      {settings && <EstimateSettings login={login} onDirtyChange={setUnsaved} />}
      {!standalone && !projectId && !create && <h1>Projets</h1>}
      {!project && feedback}
      {projects && (create
        ? <div className="estimate-flow">
            <EstimateSteps active="project" />
            <h1>Nouvelle estimation</h1>
            <p className="flow-caption">Étape 1 sur 4 · Informations du projet</p>
            <ProjectForm login={login} onDirtyChange={setUnsaved}
              onSaved={saved => router.replace(`/projets/${saved.id}/travaux`)} />
          </div>
        : <ProjectList initialProjects={projects} login={login} />)}
      {project && <ProjectDetail project={project} view={projectView} login={login}
        saving={unsaved} onDirtyChange={setUnsaved} confirmNavigation={confirmNavigation}
        onSaved={saved => setProject(current => current ? { ...current, ...saved } : current)}
        onCriteriaSaved={criteria => setProject(current => current?.estimate
          ? { ...current, estimate: { ...current.estimate, ...criteria } } : current)}>
        {loading || loadError ? feedback : children}
      </ProjectDetail>}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </main>
  </div>;
}
