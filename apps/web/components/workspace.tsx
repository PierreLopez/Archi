"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSelectedLayoutSegment } from "next/navigation";
import { announceSessionChange, observeSessionChanges } from "./session";

import { ProjectForm } from "./project-form";
import { ProjectDetail, projectPaths, type ProjectRecord, type ProjectView } from "./project-detail";
import { ProjectList, ProjectListLoading } from "./project-list";
import { useWorkspaceSnapshots } from "./workspace-snapshots";
import { EstimateSettings } from "./estimate-settings";
import { EstimateSteps } from "./estimate-steps";
import { ReferenceLibrary, referencePath, type ReferenceView } from "./reference-library";
import { WorkspaceNavigation } from "./workspace-navigation";
import { useNavigationGuard } from "./navigation-guard";
import type { LotDeparture } from "./work-lots";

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
  const { snapshots: { projects }, startRead, cancelRead, finishRead, beginUpdate, clearSection, clear } = useWorkspaceSnapshots();
  const updateProjectList = useMemo(() => beginUpdate("projects"), [beginUpdate]);
  const [createReady, setCreateReady] = useState(Boolean(create && projects));
  const [overviewReady, setOverviewReady] = useState(false);
  const [error, setError] = useState<LoadError>();
  const [busy, setBusy] = useState(false);
  const [dirtyPath, setDirtyPath] = useState<string>();
  const [lotDeparture, setLotDeparture] = useState<LotDeparture>();
  const [lotAccess, setLotAccess] = useState<"checking" | "unavailable" | "expired" | "denied">();
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [revision, retry] = useState(0);
  const activePath = useRef(pathname);
  const unsavedNow = useRef(false);
  const lotAccessRequest = useRef<AbortController | null>(null);
  const unsaved = dirtyPath === pathname;
  useLayoutEffect(() => {
    activePath.current = pathname;
    unsavedNow.current = false;
    setLotDeparture(undefined);
    setDirtyPath(current => current === pathname ? current : undefined);
  }, [pathname]);
  const setUnsaved = useCallback((dirty: boolean) => {
    if (activePath.current !== pathname) return;
    unsavedNow.current = dirty;
    setDirtyPath(dirty ? pathname : undefined);
  }, [pathname]);
  const confirmNavigation = useNavigationGuard(unsaved);
  const overview = Boolean(projectId && projectView === "overview");
  const referencesOpen = Boolean(references);
  const standalone = referencesOpen || settings;
  const wide = !create && (!projectId || overview || projectView === "estimate" || projectView === "history");
  const endpoint = standalone || busy || lotAccess ? null : !projectId ? "/api/projects"
    : overview ? `/api/projects/${projectId}/overview` : project ? null : `/api/projects/${projectId}`;
  const loadError = error?.endpoint === endpoint ? error : undefined;
  const login = settings ? "/?next=%2Fparametres" : references ? `/?next=${encodeURIComponent(referencePath(references))}` : projectId ? `/?next=${encodeURIComponent(`/projets/${projectId}${projectPaths[projectView]}`)}`
    : create ? "/?next=%2Fprojets%2Fnouveau" : "/";

  const verifyLotAccess = useCallback(async () => {
    if (!projectId) return;
    lotAccessRequest.current?.abort();
    const controller = new AbortController();
    lotAccessRequest.current = controller;
    setLotDeparture(undefined);
    setLotAccess("checking");
    try {
      const response = await fetch(`/api/projects/${projectId}`, { signal: controller.signal, cache: "no-store" });
      if (controller.signal.aborted) return;
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        setProject(undefined);
        setOverviewReady(false);
        setUnsaved(false);
        setLotAccess(response.status === 401 ? "expired" : "denied");
      } else {
        setLotAccess(response.ok ? undefined : "unavailable");
      }
    } catch {
      if (!controller.signal.aborted) setLotAccess("unavailable");
    }
  }, [projectId, setUnsaved]);

  // The verification protects every screen in the shared project layout.
  useEffect(() => () => lotAccessRequest.current?.abort(), [projectId]);

  useEffect(() => {
    if (!endpoint) return;
    const controller = new AbortController();
    const requestVersion = projectId ? undefined : startRead("projects");
    setError(undefined);
    async function read(url: string) {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          clear();
          setProject(undefined);
          window.location.replace(login);
          return;
        }
        if (projectId && (response.status === 403 || response.status === 404)) {
          setProject(undefined);
          setOverviewReady(false);
          updateProjectList(rows => rows?.filter(row => row.id !== projectId));
          setError({ endpoint: url, message: "Projet introuvable.", retryable: false });
          return;
        }
        if (response.status === 403) clearSection("projects");
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (projectId) {
          setProject(data);
          if (overview) setOverviewReady(true);
        } else if (requestVersion !== undefined) {
          finishRead("projects", requestVersion, data);
          if (create) setCreateReady(true);
        }
      } catch {
        if (!controller.signal.aborted) setError({
          endpoint: url,
          message: projectId ? "Impossible de charger le projet." : "Impossible de charger les projets.",
          retryable: true,
        });
      } finally {
        if (requestVersion !== undefined) cancelRead("projects", requestVersion);
      }
    }
    void read(endpoint);
    return () => {
      controller.abort();
      if (requestVersion !== undefined) cancelRead("projects", requestVersion);
    };
  }, [endpoint, login, overview, projectId, create, revision, startRead, cancelRead, finishRead, updateProjectList, clearSection, clear]);

  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) {
        clear();
        window.location.reload();
      }
    }
    const stopObserving = observeSessionChanges(() => {
      if (projectView === "lots" && unsavedNow.current) void verifyLotAccess();
      else window.location.reload();
    });
    window.addEventListener("pageshow", restore);
    return () => {
      stopObserving();
      window.removeEventListener("pageshow", restore);
    };
  }, [clear, projectView, verifyLotAccess]);

  async function signOut() {
    setBusy(true);
    try {
      const result = await fetch("/api/auth/sign-out", { method: "POST" });
      if (!result.ok) throw new Error();
      announceSessionChange();
      setProject(undefined);
      clear();
      router.replace("/");
    } catch {
      setNotice({ text: "Déconnexion impossible. Réessayez.", error: true });
      setBusy(false);
    }
  }

  function requestSignOut() {
    if (unsavedNow.current && projectView === "lots" && !lotAccess) {
      setLotDeparture({ leave: () => { void signOut(); } });
    } else if (!unsavedNow.current || window.confirm("Des modifications ne sont pas enregistrées. Voulez-vous vous déconnecter quand même ?")) {
      void signOut();
    }
  }

  function protectLotNavigation(event: MouseEvent<HTMLDivElement>) {
    if (!unsavedNow.current || projectView !== "lots" || lotAccess || event.defaultPrevented
      || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
    const link = event.target.closest("a[href]");
    if (!(link instanceof HTMLAnchorElement) || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    const destination = new URL(link.href);
    if (destination.origin !== window.location.origin || destination.pathname === pathname) return;
    event.preventDefault();
    const href = destination.pathname + destination.search + destination.hash;
    setLotDeparture({ href, leave: () => router.push(href) });
  }

  const loading = !standalone && !loadError && !lotAccess && (projectId ? !project || (overview && !overviewReady) : create ? !createReady : !projects);
  const projectListView = !standalone && !projectId && !create;
  const hasOverview = overview && overviewReady;
  const feedback = <>
    {loading && (projectListView ? <ProjectListLoading /> : <p role="status">Chargement…</p>)}
    {loadError && <>
      <p role="alert">{loadError.message}</p>
      {loadError.retryable && <button className="secondary" onClick={() => retry(revision + 1)}>Réessayer</button>}
      {projectId && !project && <p><Link href="/projets">← Retour aux projets</Link></p>}
    </>}
  </>;

  return <div className="workspace" onClickCapture={protectLotNavigation}>
    <WorkspaceNavigation section={settings ? "settings" : referencesOpen ? "references" : "projects"}
      atRoot={!projectId && !create && (!references || references.view === "list")} signingOut={busy} onSignOut={requestSignOut}
      confirmNavigation={confirmNavigation} />
    <main className="work-content" data-layout={standalone ? undefined : wide ? "wide" : "project"}>
      {references && <ReferenceLibrary view={references} login={login} onDirtyChange={setUnsaved} confirmNavigation={confirmNavigation} />}
      {settings && <EstimateSettings login={login} onDirtyChange={setUnsaved} />}
      {projectListView && <h1>Projets</h1>}
      {!project && feedback}
      {create && createReady && <div className="estimate-flow">
            <Link className="reference-back" href="/projets" onNavigate={confirmNavigation}>← Retour aux projets</Link>
            <EstimateSteps active="project" />
            <h1>Nouveau projet</h1>
            <p className="flow-caption">Étape 1 sur 4 · Informations du projet</p>
            <ProjectForm login={login} onDirtyChange={setUnsaved}
              onSaved={saved => router.replace(`/projets/${saved.id}/travaux`)} />
          </div>}
      {projectListView && projects && <ProjectList projects={projects} login={login} />}
      {lotAccess === "checking" && <p role="status">Vérification de l’accès au projet…</p>}
      {lotAccess === "unavailable" && <>
        <p role="alert">Impossible de vérifier l’accès au projet.</p>
        <button type="button" className="secondary" onClick={() => { void verifyLotAccess(); }}>Réessayer</button>
      </>}
      {lotAccess === "expired" && <>
        <p role="alert">Votre session a expiré.</p>
        <p><Link href={login}>Se reconnecter</Link></p>
      </>}
      {lotAccess === "denied" && <>
        <p role="alert">Projet introuvable.</p>
        <p><Link href="/projets">← Retour aux projets</Link></p>
      </>}
      {project && <ProjectDetail project={project} view={projectView} login={login}
        saving={unsaved} onDirtyChange={setUnsaved} confirmNavigation={confirmNavigation}
        lotDeparture={lotDeparture} lotAccessPending={Boolean(lotAccess)} onCancelLotDeparture={() => setLotDeparture(undefined)}
        onSaved={saved => {
          setProject(current => current ? { ...current, ...saved } : current);
          updateProjectList(rows => rows?.map(row => {
            if (row.id !== saved.id || row.name !== project.name || row.address !== project.address
              || row.property_type !== project.property_type || Number(row.area_m2) !== Number(project.area_m2)) return row;
            return { ...row, name: saved.name, address: saved.address, property_type: saved.property_type, area_m2: saved.area_m2 };
          }));
        }}
        onCriteriaSaved={criteria => setProject(current => current?.estimate
          ? { ...current, estimate: { ...current.estimate, ...criteria } } : current)}>
        {(!lotAccess || projectView === "lots") && (!loading && !loadError || hasOverview) && children}
        {(loading || loadError) && feedback}
      </ProjectDetail>}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </main>
  </div>;
}
