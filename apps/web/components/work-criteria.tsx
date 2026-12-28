"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useAutosave } from "./autosave";
import { WorkspaceScroll } from "./workspace-scroll";

export const workTypes = [
  ["refresh", "Rafraîchissement"],
  ["partial_renovation", "Rénovation partielle"],
  ["full_renovation", "Rénovation complète"],
  ["heavy_restructuring", "Restructuration lourde"],
] as const;
export const finishLevels = [
  ["economy", "Économique"], ["standard", "Standard"], ["premium", "Premium"],
] as const;
export const conditions = [
  ["good", "Bon"], ["fair", "Moyen"], ["poor", "Dégradé"],
] as const;

export type WorkCriteria = {
  work_type: typeof workTypes[number][0] | null;
  finish_level: typeof finishLevels[number][0] | null;
  initial_condition: typeof conditions[number][0] | null;
};

const fields = [
  { key: "initial_condition", name: "État du bien", options: conditions, symbol: "choice-window" },
  { key: "work_type", name: "Type de travaux", options: workTypes, symbol: "choice-masonry" },
  { key: "finish_level", name: "Gamme", options: finishLevels, symbol: "choice-layers" },
] as const;

type SaveState = "idle" | "pending" | "saving" | "saved" | "error" | "expired";

export function WorkCriteriaForm({ projectId, initial, login, onDirtyChange, onSaved }: {
  projectId: string;
  initial: Partial<WorkCriteria>;
  login: string;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (criteria: Partial<WorkCriteria>) => void;
}) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [status, setStatus] = useState<SaveState>("idle");
  const latest = useRef(initial);
  const pending = useRef(new Set<keyof WorkCriteria>());
  const inFlight = useRef(false);
  const form = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (status !== "idle" || latest.current === initial) return;
    latest.current = initial;
    setValues(initial);
  }, [initial, status]);

  function choose<K extends keyof WorkCriteria>(key: K, value: NonNullable<WorkCriteria[K]>) {
    const next = { ...latest.current, [key]: value };
    latest.current = next;
    pending.current.add(key);
    setValues(next);
    onDirtyChange(true);
    if (!inFlight.current && status !== "expired") setStatus("pending");
  }

  async function save() {
    if (inFlight.current || pending.current.size === 0) return;
    const changes = [...pending.current];
    pending.current.clear();
    const snapshot = Object.fromEntries(changes.map((key) => [key, latest.current[key]]));
    inFlight.current = true;
    setStatus("saving");
    try {
      const result = await fetch(`/api/projects/${projectId}/work-criteria`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(snapshot),
      });
      if (result.status === 401) {
        for (const key of changes) pending.current.add(key);
        setStatus("expired");
        return;
      }
      if (!result.ok) throw new Error();
      const saved: WorkCriteria = await result.json();
      onSaved(saved);
      const remaining = pending.current.size > 0;
      if (form.current) onDirtyChange(remaining);
      setStatus(remaining ? "pending" : "saved");
    } catch {
      for (const key of changes) pending.current.add(key);
      setStatus("error");
    } finally {
      inFlight.current = false;
    }
  }

  useAutosave(() => { void save(); }, status === "pending", values,
    status === "pending" || status === "saving" || status === "error" || status === "expired");

  const canContinue = fields.every(({ key }) => values[key]) && ["idle", "saved"].includes(status);

  return <div ref={form} className="criteria-form workspace-stack">
    <WorkspaceScroll label="Critères des travaux">
      <h2>Décrire les travaux</h2>
      <p className="flow-caption">Étape 2 sur 4</p>
      <div className="criteria-fields">
        {fields.map((field) => <fieldset className="property-options" data-criterion={field.key} key={field.key}>
          <legend>{field.name}</legend>
          <div>
            {field.options.map(([value, label]) => <label key={value}>
              <input type="radio" name={field.key} value={value} checked={values[field.key] === value}
                onChange={() => choose(field.key, value)} />
              <span className={`choice-symbol ${field.symbol}`} aria-hidden="true" />
              <span>{label}</span>
            </label>)}
          </div>
        </fieldset>)}
      </div>
    </WorkspaceScroll>
    <footer className="workspace-footer">
      {status === "pending" && <p role="status">Enregistrement en attente…</p>}
      {status === "saving" && <p role="status">Enregistrement…</p>}
      {status === "saved" && <p role="status">Critères enregistrés.</p>}
      {status === "expired" && <>
        <p role="alert">Votre session a expiré. Vos choix restent affichés mais ne sont pas enregistrés.</p>
        <a href={login}>Se reconnecter</a>
      </>}
      {status === "error" && <>
        <p role="alert">Enregistrement impossible. Vos choix restent affichés.</p>
        <button type="button" className="secondary" onClick={() => { void save(); }}>Réessayer</button>
      </>}
      <div className="flow-actions">
        <button type="button" className="secondary" disabled={!canContinue}
          onClick={() => router.push(`/projets/${projectId}/lots`)}>
          Détailler les lots
        </button>
        <button type="button" disabled={!canContinue}
          onClick={() => router.push(`/projets/${projectId}/estimation`)}>
          Estimer maintenant <span aria-hidden="true">→</span>
        </button>
      </div>
    </footer>
  </div>;
}
