"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Project } from "./project-form";
import { useWorkspaceSnapshots } from "./workspace-snapshots";
import { projectStatuses, type ProjectStatus } from "./project-status";
import { readProjectSearch, rememberProjectSearch } from "./session";
import { WorkspaceScroll } from "./workspace-scroll";

export type ProjectSummary = Project & {
  status: ProjectStatus;
  updated_at: string;
  budget_ht: string | null;
  fees_ht: string | null;
};

const number = new Intl.NumberFormat("fr-FR");
const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "Europe/Paris" });

function amount(value: string | null | undefined) {
  return value == null ? <span className="project-empty-amount">Non calculé</span> : money.format(value as `${number}`) + " HT";
}

function searchable(value: string) {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("fr");
}

export function ProjectListLoading() {
  return <>
    <p className="visually-hidden" role="status">Chargement des projets…</p>
    <div className="project-list-loading workspace-stack" aria-hidden="true">
      <div className="project-toolbar">
        <span className="project-list-placeholder project-list-placeholder-search" />
        <span className="project-list-placeholder project-list-placeholder-action" />
      </div>
      <div className="workspace-scroll">
        <ul className="project-list">
          {[1, 2, 3].map(row => <li className="project-list-row" key={row}>
            <div className="project-identity">
              <span className="project-list-placeholder project-list-placeholder-name" />
              <span className="project-list-placeholder project-list-placeholder-address" />
            </div>
            <div className="project-facts">
              {[1, 2, 3, 4].map(column => <span className="project-list-placeholder" key={column} />)}
            </div>
            <span className="project-list-placeholder project-list-placeholder-action" />
          </li>)}
        </ul>
      </div>
    </div>
  </>;
}

export function ProjectList({ projects, login }: {
  projects: ProjectSummary[]; login: string;
}) {
  const { beginUpdate, clear } = useWorkspaceSnapshots();
  const [search, setSearch] = useState(readProjectSearch);
  const [target, setTarget] = useState<ProjectSummary>();
  const [savingStatus, setSavingStatus] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const dialog = useRef<HTMLDialogElement>(null);
  const deleteTrigger = useRef<HTMLElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const createLink = useRef<HTMLAnchorElement>(null);
  const statusFocus = useRef<HTMLSelectElement>(null);
  const focusAfterDeletion = useRef(false);
  const filter = searchable(search.trim());
  const visible = projects.filter(project => searchable(project.name).includes(filter));

  useLayoutEffect(() => {
    if (savingStatus) return;
    if (document.activeElement === document.body) statusFocus.current?.focus();
    statusFocus.current = null;
  }, [savingStatus]);

  useLayoutEffect(() => {
    if (!focusAfterDeletion.current) return;
    (searchInput.current ?? createLink.current)?.focus();
    focusAfterDeletion.current = false;
  }, [projects]);

  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      if (!(event.target instanceof Node)) return;
      for (const actions of list.current?.querySelectorAll<HTMLDetailsElement>(".project-actions[open]") ?? []) {
        if (!actions.contains(event.target)) actions.open = false;
      }
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, []);

  function changeSearch(value: string) {
    setSearch(value);
    rememberProjectSearch(value);
    list.current?.scrollTo({ top: 0 });
  }

  async function changeStatus(project: ProjectSummary, status: ProjectStatus, select: HTMLSelectElement) {
    if (savingStatus || status === project.status) return;
    if (document.activeElement === select) statusFocus.current = select;
    setSavingStatus(project.id);
    setNotice({ text: "Enregistrement du statut…" });
    const updateProjects = beginUpdate("projects");
    try {
      const response = await fetch(`/api/projects/${project.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (response.status === 401) {
        clear();
        window.location.replace(login);
        return;
      }
      if (!response.ok) throw new Error();
      const saved: Pick<ProjectSummary, "status" | "updated_at"> = await response.json();
      updateProjects(rows => {
        const current = rows?.find(row => row.id === project.id);
        if (!rows || !current || Date.parse(current.updated_at) > Date.parse(saved.updated_at)) return rows;
        return [{ ...current, ...saved }, ...rows.filter(row => row.id !== project.id)];
      });
      setNotice({ text: "Statut enregistré." });
    } catch {
      setNotice({ text: "Impossible de modifier le statut. Réessayez.", error: true });
    } finally {
      setSavingStatus(undefined);
    }
  }

  async function removeProject() {
    if (!target || deleting) return;
    setDeleting(true);
    setDeleteError(false);
    const updateProjects = beginUpdate("projects");
    try {
      const response = await fetch(`/api/projects/${target.id}`, { method: "DELETE" });
      if (response.status === 401) {
        clear();
        window.location.replace(login);
        return;
      }
      // The project may already be gone if a previous response was lost.
      if (!response.ok && response.status !== 404) throw new Error();
      focusAfterDeletion.current = true;
      dialog.current?.close();
      updateProjects(rows => rows?.filter(row => row.id !== target.id));
      setNotice({ text: "Projet supprimé." });
    } catch {
      setDeleteError(true);
    } finally {
      setDeleting(false);
    }
  }

  return <>
    <div className="workspace-chrome">
      <div className="project-toolbar">
        {(projects.length > 0 || search) && <label>
          Rechercher un projet
          <input ref={searchInput} type="search" value={search} maxLength={200} placeholder="Nom du projet"
            onChange={event => changeSearch(event.target.value)} />
        </label>}
        <Link ref={createLink} className="action" href="/projets/nouveau">Créer un projet</Link>
      </div>
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </div>
    <WorkspaceScroll label="Liste des projets" ref={list}>
      {projects.length === 0 ? <p>Aucun projet enregistré.</p> : visible.length === 0 ? <>
        <p role="status">Aucun projet trouvé.</p>
        <button type="button" className="secondary" onClick={() => { changeSearch(""); searchInput.current?.focus(); }}>
          Effacer la recherche
        </button>
      </> : <ul className="project-list">
        {visible.map(project => <li className="project-list-row" key={project.id}>
          <div className="project-identity">
            <Link href={`/projets/${project.id}`}>{project.name}</Link>
            <span>{project.address}</span>
          </div>
          <dl className="project-facts">
            <div><dt>Surface</dt><dd>{number.format(Number(project.area_m2))} m²</dd></div>
            <div><dt>Budget courant HT</dt><dd>{amount(project.budget_ht)}</dd></div>
            <div><dt>Honoraires</dt><dd>{amount(project.fees_ht)}</dd></div>
            <div><dt>Modifié le</dt><dd>{project.updated_at
              ? <time dateTime={project.updated_at}>{date.format(new Date(project.updated_at))}</time> : "—"}</dd></div>
          </dl>
          <div className="project-row-actions">
            <select className="archi-select" aria-label={`Statut de ${project.name}`}
              value={project.status ?? "draft"} disabled={Boolean(savingStatus)}
              onChange={event => void changeStatus(project, event.target.value as ProjectStatus, event.currentTarget)}>
              {Object.entries(projectStatuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select>
            <details className="project-actions" onToggle={event => {
              if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest" });
            }} onBlur={event => {
              const next = event.relatedTarget;
              const actions = event.currentTarget;
              // A touch in WebKit can focus the scroll region before the button's click.
              if (next && !actions.contains(next) && !next.contains(actions)) actions.open = false;
            }} onKeyDown={event => {
              if (event.key !== "Escape" || !event.currentTarget.open) return;
              event.preventDefault();
              event.currentTarget.open = false;
              event.currentTarget.querySelector("summary")?.focus();
            }}>
              <summary aria-label={`Actions pour ${project.name}`}>Actions</summary>
              <div className="project-actions-panel">
                <button type="button" className="project-delete" aria-label={`Supprimer ${project.name}`}
                  disabled={savingStatus === project.id} onClick={event => {
                    const actions = event.currentTarget.closest("details");
                    deleteTrigger.current = actions?.querySelector("summary") ?? null;
                    setTarget(project);
                    setDeleteError(false);
                    dialog.current?.showModal();
                    if (actions) actions.open = false;
                  }}>Supprimer</button>
              </div>
            </details>
          </div>
        </li>)}
      </ul>}
    </WorkspaceScroll>
    <dialog ref={dialog} className="reference-dialog project-delete-dialog" aria-labelledby="delete-project-title"
      aria-describedby="delete-project-desc" onCancel={event => { if (deleting) event.preventDefault(); }}
      onClose={() => {
        const trigger = deleteTrigger.current;
        if (trigger?.isConnected && !focusAfterDeletion.current) trigger.focus();
        deleteTrigger.current = null;
        setTarget(undefined);
      }}>
      <h2 id="delete-project-title">Supprimer le projet ?</h2>
      <p id="delete-project-desc">« {target?.name} » et tout son historique seront supprimés définitivement.</p>
      {deleteError && <p role="alert">Impossible de supprimer le projet. Réessayez.</p>}
      <div className="reference-actions">
        <button type="button" className="secondary" disabled={deleting} onClick={() => dialog.current?.close()}>Annuler</button>
        <button type="button" disabled={deleting} onClick={() => void removeProject()}>
          {deleting ? "Suppression…" : "Supprimer définitivement"}
        </button>
      </div>
    </dialog>
  </>;
}
