"use client";

import Link from "next/link";
import type { ConfirmNavigation } from "./navigation-guard";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { formatEstimateAmount } from "./estimate-amount";
import { EstimateHistory } from "./estimate-history";
import { EstimateSteps } from "./estimate-steps";
import { InitialEstimate, type EstimateResult } from "./initial-estimate";
import { ProjectForm, type Project } from "./project-form";
import { projectStatuses } from "./project-status";
import { WorkCriteriaForm, type WorkCriteria } from "./work-criteria";
import { WorkLots, type LotDeparture } from "./work-lots";
import { WorkspaceScroll } from "./workspace-scroll";

export const projectPaths = {
  overview: "",
  information: "/informations",
  work: "/travaux",
  lots: "/lots",
  estimate: "/estimation",
  history: "/historique",
};
export type ProjectView = keyof typeof projectPaths;

const tabs = [
  { view: "overview", label: "Aperçu" },
  { view: "estimate", label: "Estimation" },
  { view: "history", label: "Historique" },
] as const;
const number = new Intl.NumberFormat("fr-FR");

type CurrentEstimate = {
  budget_ht: string;
  price_per_m2_ht: string;
  area_m2: string;
  fees_ht: string | null;
  fee_pending: boolean;
  approved_budget?: { name: string | null; budget_ht: string; difference_ht: string };
};
export type ProjectRecord = Project & { current_estimate?: CurrentEstimate | null };

function ProjectOverview({ project, workComplete, path }: {
  project: ProjectRecord; workComplete: boolean; path: string;
}) {
  const result = project.current_estimate;
  return <section className="project-overview" aria-labelledby="project-overview-title">
    <h2 id="project-overview-title">{result ? "Estimation globale" : "Estimation à compléter"}</h2>
    {result && <>
      <div className="result-banner">
        <dl className="result-main">
          <dt>Budget travaux HT</dt>
          <dd className="estimate-total">{formatEstimateAmount(result.budget_ht)}</dd>
        </dl>
        <dl className="result-side">
          <dt>Honoraires HT</dt>
          <dd><strong>{result.fee_pending ? "À confirmer" : result.fees_ht !== null ? formatEstimateAmount(result.fees_ht) : "À calculer"}</strong></dd>
          <dt className="visually-hidden">Prix au m² HT</dt>
          <dd className="project-overview-unit">{formatEstimateAmount(result.price_per_m2_ht)}/m² HT</dd>
        </dl>
      </div>
      {result.approved_budget && <dl className="result-tax">
        <div><dt>Budget validé HT</dt><dd>{formatEstimateAmount(result.approved_budget.budget_ht)}</dd></div>
        <div><dt>Écart au budget validé</dt><dd>{Number(result.approved_budget.difference_ht) > 0 ? "+" : ""}
          {formatEstimateAmount(result.approved_budget.difference_ht)}</dd></div>
      </dl>}
      {Number(result.area_m2) !== Number(project.area_m2) && (
        <p className="source-note">Estimation calculée sur {number.format(Number(result.area_m2))} m².</p>
      )}
    </>}
    <div className="reference-actions">
      <Link className="action" href={path + (result || workComplete ? projectPaths.estimate : projectPaths.work)}>
        {result ? "Modifier l’estimation" : "Reprendre la saisie"}
      </Link>
      <Link className="reference-secondary" href={path + projectPaths.information}>Modifier le projet</Link>
    </div>
  </section>;
}

type PanelProps = {
  project: ProjectRecord;
  login: string;
  onDirtyChange: (dirty: boolean) => void;
  confirmNavigation: ConfirmNavigation;
  lotDeparture?: LotDeparture;
  lotAccessPending: boolean;
  onCancelLotDeparture: () => void;
  onSaved: (project: Project) => void;
  onCriteriaSaved: (criteria: Partial<WorkCriteria>) => void;
};
const ProjectPanelContext = createContext<(PanelProps & {
  savedEstimate?: EstimateResult;
  clearSavedEstimate: () => void;
  showSavedEstimate: (result: EstimateResult) => void;
}) | null>(null);

export function ProjectDetail({ project, view, login, saving, onDirtyChange, confirmNavigation, onSaved, onCriteriaSaved,
  lotDeparture, lotAccessPending, onCancelLotDeparture, children }: PanelProps & {
  view: ProjectView;
  saving: boolean;
  children: ReactNode;
}) {
  const router = useRouter();
  const [savedEstimate, setSavedEstimate] = useState<EstimateResult>();
  const { id, estimate } = project;
  const path = `/projets/${id}`;
  const workComplete = Boolean(estimate?.work_type && estimate.finish_level && estimate.initial_condition);
  const editing = view === "information" || view === "work" || view === "lots";

  return <div className="estimate-flow project-detail workspace-stack">
    {!lotAccessPending && <div className="workspace-chrome">
      <header className="project-header">
        <Link className="reference-back" href={editing ? path : "/projets"} onNavigate={confirmNavigation}>
          {editing ? "← Retour à l’aperçu" : "← Retour aux projets"}
        </Link>
        <h1>{project.name}</h1>
        <div className="project-header-meta">
          <span>{project.address}</span>
          <span>{number.format(Number(project.area_m2))} m²</span>
          <span className="project-status">{projectStatuses[project.status ?? "draft"]}</span>
        </div>
        {!editing && <nav className="project-tabs" aria-label="Navigation du projet">
          {tabs.map(tab => <Link key={tab.view} href={path + projectPaths[tab.view]} onNavigate={confirmNavigation}
            aria-current={tab.view === view ? "page" : undefined}>{tab.label}</Link>)}
        </nav>}
      </header>
      {editing && estimate?.status === "draft" && <EstimateSteps active={view === "information" ? "project" : view}
        projectId={id} saving={saving && view !== "lots"} workComplete={workComplete} confirmNavigation={confirmNavigation} />}
    </div>}
    <ProjectPanelContext.Provider value={{
      project, login, onDirtyChange, confirmNavigation, onSaved, onCriteriaSaved, savedEstimate,
      lotDeparture, lotAccessPending, onCancelLotDeparture,
      clearSavedEstimate: () => setSavedEstimate(undefined),
      showSavedEstimate: result => {
        setSavedEstimate(result);
        router.push(path + projectPaths.estimate);
      },
    }}>{children}</ProjectPanelContext.Provider>
  </div>;
}

export function ProjectPanel({ view }: { view: ProjectView }) {
  const details = useContext(ProjectPanelContext);
  const savedEstimate = details?.savedEstimate;
  const clearSavedEstimate = details?.clearSavedEstimate;
  useEffect(() => {
    if (view === "estimate" && savedEstimate) clearSavedEstimate?.();
  }, [view, savedEstimate, clearSavedEstimate]);
  if (!details) return null;
  const { project, login, onDirtyChange, onSaved, onCriteriaSaved, showSavedEstimate, confirmNavigation,
    lotDeparture, lotAccessPending, onCancelLotDeparture } = details;
  const { id, estimate } = project;

  switch (view) {
    case "overview":
      return <WorkspaceScroll label="Aperçu du projet">
        <ProjectOverview project={project}
          workComplete={Boolean(estimate?.work_type && estimate.finish_level && estimate.initial_condition)} path={`/projets/${id}`} />
      </WorkspaceScroll>;
    case "history":
      return <EstimateHistory projectId={id} login={login} />;
    case "estimate":
      return <InitialEstimate projectId={id} projectArea={project.area_m2} login={login} initialResult={savedEstimate}
        onDirtyChange={onDirtyChange} confirmNavigation={confirmNavigation} canEditWork={estimate?.status === "draft"} />;
    case "lots":
      return <WorkLots projectId={id} login={login} onDirtyChange={onDirtyChange}
        showSavedEstimate={showSavedEstimate} confirmNavigation={confirmNavigation}
        departure={lotDeparture} onCancelDeparture={onCancelLotDeparture} suspended={lotAccessPending} />;
    case "work":
      return estimate?.status === "draft"
        ? <WorkCriteriaForm projectId={id} initial={estimate} login={login} onDirtyChange={onDirtyChange} onSaved={onCriteriaSaved} />
        : <p role="alert">Aucun brouillon de travaux disponible.</p>;
    case "information":
      return <ProjectForm project={project} login={login} onSaved={onSaved} onDirtyChange={onDirtyChange} />;
  }
}
