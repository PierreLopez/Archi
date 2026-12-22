"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

export type ProjectFields = { name: string; address: string; property_type: string; area_m2: string };
export type Project = Omit<ProjectFields, "area_m2"> & {
  id: string;
  area_m2: string | number;
  estimate?: { status: "draft" } | null;
};

const empty: ProjectFields = { name: "", address: "", property_type: "", area_m2: "" };
const propertyTypes = ["Appartement", "Maison", "Autre"];
type SaveState = "idle" | "pending" | "saving" | "saved" | "invalid" | "error";

export function ProjectForm({ project, login, onSaved, onDirtyChange }: {
  project?: Project;
  login: string;
  onSaved: (project: Project) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const initial = project ? {
    name: project.name, address: project.address, property_type: project.property_type, area_m2: String(project.area_m2),
  } : empty;
  const [values, setValues] = useState(initial);
  const [status, setStatus] = useState<SaveState>("idle");
  const latest = useRef(initial);
  const persisted = useRef(initial);
  const active = useRef(false);
  const requestId = useRef<string>(null);
  const form = useRef<HTMLFormElement>(null);

  function change(field: keyof ProjectFields, value: string) {
    const next = { ...latest.current, [field]: value };
    latest.current = next;
    setValues(next);
    onDirtyChange?.(true);
    if (project && !active.current) setStatus("pending");
  }

  async function save() {
    if (active.current) return;
    if (!form.current?.checkValidity() || !latest.current.name.trim() || !latest.current.address.trim()) {
      setStatus("invalid");
      return;
    }
    const snapshot = latest.current;
    if (project && snapshot === persisted.current) {
      setStatus("saved");
      return;
    }
    active.current = true;
    setStatus("saving");
    try {
      if (!project && !requestId.current) requestId.current = crypto.randomUUID();
      const payload = project ? snapshot : { ...snapshot, id: requestId.current };
      const send = (url: string, method: "PUT" | "POST", body: ProjectFields) =>
        fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const response = await send(project ? `/api/projects/${project.id}` : "/api/projects",
        project ? "PUT" : "POST", payload);
      if (response.status === 401) {
        window.location.replace(login);
        return;
      }
      if (!response.ok) {
        setStatus(response.status === 422 ? "invalid" : "error");
        return;
      }
      let saved: Project = await response.json();
      // A retry can recover a project already committed before the previous response was lost.
      if (!project && response.status === 200 && (
        saved.name !== snapshot.name.trim() || saved.address !== snapshot.address.trim()
        || saved.property_type !== snapshot.property_type.trim()
        || Number(saved.area_m2) !== Number(snapshot.area_m2)
      )) {
        const updated = await send(`/api/projects/${saved.id}`, "PUT", snapshot);
        if (!updated.ok) {
          setStatus(updated.status === 422 ? "invalid" : "error");
          return;
        }
        saved = await updated.json();
      }
      persisted.current = snapshot;
      onDirtyChange?.(latest.current !== snapshot);
      onSaved(saved);
      setStatus(latest.current === snapshot ? "saved" : "pending");
    } catch {
      setStatus("error");
    } finally {
      active.current = false;
    }
  }

  // Serialise saves. Edits made during a request are sent after it finishes.
  const saveRef = useRef(save);
  useEffect(() => { saveRef.current = save; });
  useEffect(() => {
    if (!project || status !== "pending") return;
    const timer = window.setTimeout(() => { void saveRef.current(); }, 450);
    return () => window.clearTimeout(timer);
  }, [project, status, values]);

  useEffect(() => {
    if (!project || !["pending", "saving", "error", "invalid"].includes(status)) return;
    function protect(event: BeforeUnloadEvent) {
      if (latest.current !== persisted.current) event.preventDefault();
    }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [project, status]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save();
  }

  const saving = status === "saving";
  const types = values.property_type && !propertyTypes.includes(values.property_type)
    ? [...propertyTypes, values.property_type] : propertyTypes;

  return <form className="project-form" method="post" ref={form} onSubmit={submit}>
    <fieldset disabled={!project && saving}>
      <label>Nom du projet<input name="name" value={values.name} onChange={(e) => change("name", e.target.value)}
        maxLength={200} required /></label>
      <label>Adresse<input name="address" value={values.address} onChange={(e) => change("address", e.target.value)}
        maxLength={500} required /></label>
      <fieldset className="property-options">
        <legend>Type de bien</legend>
        <div>
          {types.map((type) => <label key={type}>
            <input type="radio" name="property_type" value={type} checked={values.property_type === type}
              onChange={() => change("property_type", type)} required />
            {type}
          </label>)}
        </div>
      </fieldset>
      <label>Surface (m²)<input name="area_m2" type="number" step="0.01" min="0.01" max="99999999.99"
        value={values.area_m2} onChange={(e) => change("area_m2", e.target.value)} required /></label>
      <button disabled={saving}>{project ? "Enregistrer" : "Créer le projet"}</button>
    </fieldset>
    {status === "pending" && <p role="status">Enregistrement en attente…</p>}
    {status === "saving" && <p role="status">{project ? "Enregistrement…" : "Création…"}</p>}
    {status === "saved" && <p role="status">Projet enregistré.</p>}
    {status === "invalid" && <p role="alert">Renseignez les quatre champs, avec une surface supérieure à zéro.</p>}
    {status === "error" && <p role="alert">{project
      ? "Enregistrement impossible. Les modifications restent dans le formulaire. Sélectionnez Enregistrer pour réessayer."
      : "Création impossible. Sélectionnez Créer le projet pour réessayer."}</p>}
  </form>;
}
