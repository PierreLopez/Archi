"use client";

import { useState, type ReactNode } from "react";
import { formatEstimateAmount } from "./estimate-amount";
import { EstimateHistory } from "./estimate-history";
import { EstimateSteps } from "./estimate-steps";
import { InitialEstimate } from "./initial-estimate";
import { ProjectForm, type Project } from "./project-form";
import { projectStatuses } from "./project-status";
import { WorkCriteriaForm } from "./work-criteria";
import { WorkLots } from "./work-lots";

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
      <a className="action" href={path + (result || workComplete ? projectPaths.estimate : projectPaths.work)}>
        {result ? "Modifier l’estimation" : "Reprendre la saisie"}
      </a>
      <a className="reference-secondary" href={path + projectPaths.information}>Modifier le projet</a>
    </div>
  </section>;
}

export function ProjectDetail({ project, view, login, saving, onDirtyChange, onSaved, lotDeparture, lotAccessPending, onCancelLotDeparture }: {
  project: ProjectRecord;
  view: ProjectView;
  login: string;
  saving: boolean;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (project: Project) => void;
  lotDeparture?: () => void;
  lotAccessPending: boolean;
  onCancelLotDeparture: () => void;
}) {
  const [workReady, setWorkReady] = useState<boolean>();
  const { id, estimate } = project;
  const path = `/projets/${id}`;
  const workComplete = workReady ?? Boolean(estimate?.work_type && estimate.finish_level && estimate.initial_condition);
  const editing = view !== "overview" && view !== "history";
  const activeTab = editing ? "estimate" : view;
  let panel: ReactNode;

  switch (view) {
    case "overview":
      panel = <ProjectOverview project={project} workComplete={workComplete} path={path} />;
      break;
    case "history":
      panel = <EstimateHistory projectId={id} login={login} />;
      break;
    case "estimate":
      panel = <InitialEstimate projectId={id} projectArea={project.area_m2} login={login} onDirtyChange={onDirtyChange} />;
      break;
    case "lots":
      panel = <WorkLots projectId={id} login={login} onDirtyChange={onDirtyChange}
        departure={lotDeparture} onCancelDeparture={onCancelLotDeparture} suspended={lotAccessPending} />;
      break;
    case "work":
      panel = estimate?.status === "draft" ? <>
        <h2>Décrire les travaux</h2>
        <p className="flow-caption">Étape 2 sur 4</p>
        <WorkCriteriaForm projectId={id} initial={estimate} login={login} onDirtyChange={onDirtyChange} onSaved={setWorkReady} />
      </> : <p role="alert">Aucun brouillon de travaux disponible.</p>;
      break;
    case "information":
      panel = <>
        <h2>Informations du projet</h2>
        <p className="flow-caption">Étape 1 sur 4</p>
        <ProjectForm project={project} login={login} onSaved={onSaved} onDirtyChange={onDirtyChange} />
      </>;
  }

  return <div className="estimate-flow project-detail">
    {!lotAccessPending && <header className="project-header">
      {/* Keep document navigation so the browser can protect unsaved changes. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a className="reference-back" href="/projets">← Retour aux projets</a>
      <h1>{project.name}</h1>
      <div className="project-header-meta">
        <span>{project.address}</span>
        <span>{number.format(Number(project.area_m2))} m²</span>
        <span className="project-status">{projectStatuses[project.status ?? "draft"]}</span>
      </div>
      <nav className="project-tabs" aria-label="Navigation du projet">
        {tabs.map(tab => <a key={tab.view} href={path + projectPaths[tab.view]}
          aria-current={tab.view === view ? "page" : tab.view === activeTab ? "location" : undefined}>{tab.label}</a>)}
      </nav>
    </header>}
    {!lotAccessPending && editing && estimate?.status === "draft" && <EstimateSteps active={view === "information" ? "project" : view}
      projectId={id} saving={saving && view !== "lots"} workComplete={workComplete} />}
    {panel}
  </div>;
}
