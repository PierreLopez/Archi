"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { announceSessionChange, observeSessionChanges } from "./session";

type Project = { id: string; name: string; address: string; area_m2: string | number; property_type: string };
const number = new Intl.NumberFormat("fr-FR");
type Loaded = { projects: Project[] } | { project: Project } | { error: string };

export function Workspace({ projectId }: { projectId?: string }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const [revision, retry] = useState(0);
  const endpoint = projectId ? `/api/projects/${projectId}` : "/api/projects";
  const login = projectId ? `/?next=${encodeURIComponent(`/projets/${projectId}`)}` : "/";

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
    setBusy(true);
    try {
      const result = await fetch("/api/auth/sign-out", { method: "POST" });
      if (!result.ok) throw new Error();
      announceSessionChange();
      window.location.replace("/");
    } catch {
      setNotice({ text: "Déconnexion impossible. Réessayez.", error: true });
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice(undefined);
    try {
      const response = await fetch(endpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
      });
      if (response.status === 401) {
        window.location.replace(login);
        return;
      }
      if (!response.ok) {
        setNotice({ text: response.status === 422 ? "Vérifiez les informations du projet."
          : "Enregistrement impossible. Réessayez.", error: true });
        return;
      }
      setLoaded({ project: await response.json() });
      setNotice({ text: "Projet enregistré.", error: false });
    } catch {
      setNotice({ text: "Enregistrement impossible. Réessayez.", error: true });
    } finally {
      setBusy(false);
    }
  }

  return <div className="workspace">
    <aside className="sidebar">
      <span className="brand">Archi</span>
      <nav aria-label="Navigation principale"><Link href="/projets" aria-current={projectId ? undefined : "page"}>Projets</Link></nav>
      <button className="secondary" disabled={busy} onClick={signOut}>Se déconnecter</button>
    </aside>
    <main className="work-content">
      <h1>{loaded && "project" in loaded ? loaded.project.name : projectId ? "Projet" : "Projets"}</h1>
      {!loaded && <p role="status">Chargement…</p>}
      {loaded && "error" in loaded && <>
        <p role="alert">{loaded.error}</p>
        <button className="secondary" onClick={() => { setLoaded(undefined); retry(revision + 1); }}>Réessayer</button>
      </>}
      {loaded && "projects" in loaded && (loaded.projects.length ? <ul className="project-list">
        {loaded.projects.map((project) => <li key={project.id}>
          <Link href={`/projets/${project.id}`}><strong>{project.name}</strong>
            <span>{project.address} · {number.format(Number(project.area_m2))} m²</span>
          </Link>
        </li>)}
      </ul> : <p>Aucun projet enregistré.</p>)}
      {loaded && "project" in loaded && <form className="project-form" method="post" onSubmit={save}>
        <label>Nom du projet<input name="name" defaultValue={loaded.project.name} maxLength={200} required /></label>
        <label>Adresse<input name="address" defaultValue={loaded.project.address} maxLength={500} required /></label>
        <label>Type de bien<input name="property_type" defaultValue={loaded.project.property_type} maxLength={100} required /></label>
        <label>Surface (m²)<input name="area_m2" type="number" step="0.01" min="0.01" max="99999999.99"
          defaultValue={loaded.project.area_m2} required /></label>
        <button disabled={busy}>{busy ? "Enregistrement…" : "Enregistrer"}</button>
      </form>}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </main>
  </div>;
}
