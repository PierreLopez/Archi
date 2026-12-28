"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { announceSessionChange, observeSessionChanges } from "./session";

import { ProjectForm } from "./project-form";
import { ProjectDetail, projectPaths, type ProjectRecord, type ProjectView } from "./project-detail";
import { ProjectList, type ProjectSummary } from "./project-list";
import { EstimateSettings } from "./estimate-settings";
import { EstimateSteps } from "./estimate-steps";
import { ReferenceLibrary, referencePath, type ReferenceView } from "./reference-library";
import { WorkspaceNavigation } from "./workspace-navigation";
type Loaded = { projects: ProjectSummary[] } | { project: ProjectRecord }
  | { error: string; retryable: boolean; loginRequired?: boolean };

export function Workspace({ projectId, projectView = "overview", create = false, references, settings = false }: {
  projectId?: string; projectView?: ProjectView; create?: boolean; references?: ReferenceView; settings?: boolean;
}) {
  const router = useRouter();
  const [request, setRequest] = useState<{ endpoint: string; data: Loaded }>();
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsavedState] = useState(false);
  const unsavedNow = useRef(false);
  const setUnsaved = useCallback((value: boolean) => {
    unsavedNow.current = value;
    setUnsavedState(value);
  }, []);
  const [lotDeparture, setLotDeparture] = useState<(() => void)>();
  const [lotAccess, setLotAccess] = useState<"checking" | "unavailable">();
  const [lotAccessAttempt, setLotAccessAttempt] = useState(0);
  const lotAccessController = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [revision, retry] = useState(0);
  const endpoint = projectId ? `/api/projects/${projectId}${projectView === "overview" ? "/overview" : ""}` : "/api/projects";
  const loaded = request?.endpoint === endpoint ? request.data : undefined;
  const referencesOpen = Boolean(references);
  const standalone = referencesOpen || settings;
  const wide = !create && (!projectId || projectView === "overview" || projectView === "estimate" || projectView === "history");
  const login = settings ? "/?next=%2Fparametres" : references ? `/?next=${encodeURIComponent(referencePath(references))}` : projectId ? `/?next=${encodeURIComponent(`/projets/${projectId}${projectPaths[projectView]}`)}`
    : create ? "/?next=%2Fprojets%2Fnouveau" : "/";

  const verifyLotAccess = useCallback(() => {
    lotAccessController.current?.abort();
    setLotDeparture(undefined);
    setLotAccess("checking");
    setLotAccessAttempt(attempt => attempt + 1);
  }, []);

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
    const stopObserving = observeSessionChanges(() => {
      if (projectView === "lots" && unsavedNow.current) verifyLotAccess();
      else window.location.reload();
    });
    window.addEventListener("pageshow", restore);
    return () => {
      controller.abort();
      stopObserving();
      window.removeEventListener("pageshow", restore);
    };
  }, [endpoint, login, projectId, projectView, standalone, revision, verifyLotAccess]);

  useEffect(() => {
    if (!lotAccessAttempt || projectView !== "lots") return;
    const controller = new AbortController();
    lotAccessController.current = controller;
    async function verify() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal, cache: "no-store" });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 404) {
          const loginRequired = response.status === 401;
          setRequest({ endpoint, data: {
            error: loginRequired ? "Votre session a expiré." : "Projet introuvable.",
            retryable: false, loginRequired,
          } });
          setUnsaved(false);
        } else if (!response.ok) {
          throw new Error();
        }
        setLotAccess(undefined);
      } catch {
        if (!controller.signal.aborted) setLotAccess("unavailable");
      }
    }
    void verify();
    return () => controller.abort();
  }, [endpoint, lotAccessAttempt, projectView, setUnsaved]);

  async function signOut() {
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

  function requestSignOut() {
    if (unsavedNow.current && projectView === "lots" && !lotAccess) {
      setLotDeparture(() => () => { void signOut(); });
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
    if (destination.origin !== window.location.origin || destination.pathname === window.location.pathname) return;
    event.preventDefault();
    setLotDeparture(() => () => window.location.assign(destination.href));
  }

  return <div className="workspace" onClickCapture={protectLotNavigation}>
    <WorkspaceNavigation section={settings ? "settings" : referencesOpen ? "references" : "projects"}
      atRoot={!projectId && !create && (!references || references.view === "list")} signingOut={busy} onSignOut={requestSignOut} />
    <main className="work-content" data-layout={standalone ? undefined : wide ? "wide" : "project"}>
      {references && <ReferenceLibrary view={references} login={login} onDirtyChange={setUnsaved} />}
      {settings && <EstimateSettings login={login} onDirtyChange={setUnsaved} />}
      {!standalone && !projectId && !create && <h1>Projets</h1>}
      {!standalone && !loaded && <p role="status">Chargement…</p>}
      {loaded && "error" in loaded && <>
        <p role="alert">{loaded.error}</p>
        {loaded.loginRequired && <p><a href={login}>Se reconnecter</a></p>}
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
      {lotAccess === "checking" && <p role="status">Vérification de l’accès au projet…</p>}
      {lotAccess === "unavailable" && <>
        <p role="alert">Impossible de vérifier l’accès au projet.</p>
        <button type="button" className="secondary" onClick={verifyLotAccess}>Réessayer</button>
      </>}
      {loaded && "project" in loaded && <ProjectDetail key={loaded.project.id} project={loaded.project} view={projectView}
        login={login} saving={unsaved} onDirtyChange={setUnsaved} lotDeparture={lotDeparture}
        lotAccessPending={Boolean(lotAccess)} onCancelLotDeparture={() => setLotDeparture(undefined)}
        onSaved={saved => setRequest({ endpoint, data: { project: { ...loaded.project, ...saved } } })} />}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </main>
  </div>;
}
