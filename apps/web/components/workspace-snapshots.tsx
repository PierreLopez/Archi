"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { ProjectSummary } from "./project-list";
import type { ReferencePage } from "./reference-library";
import type { RuleSet } from "./estimate-settings";
import { observeSessionChanges } from "./session";

type Snapshots = {
  projects: ProjectSummary[];
  references: ReferencePage;
  rules: RuleSet;
};
type Section = keyof Snapshots;

type WorkspaceSnapshots = {
  snapshots: Partial<Snapshots>;
  startRead: (section: Section) => number;
  finishRead: <K extends Section>(section: K, read: number, value: Snapshots[K]) => void;
  update: <K extends Section>(section: K, change: (current: Snapshots[K] | undefined) => Snapshots[K] | undefined) => void;
  clear: () => void;
};

const SnapshotsContext = createContext<WorkspaceSnapshots | null>(null);

export function WorkspaceSnapshotsProvider({ children }: { children: ReactNode }) {
  const [snapshots, setSnapshots] = useState<Partial<Snapshots>>({});
  const versions = useRef({ projects: 0, references: 0, rules: 0 });
  const startRead = useCallback((section: Section) => ++versions.current[section], []);
  const finishRead: WorkspaceSnapshots["finishRead"] = useCallback((section, read, value) => {
    if (versions.current[section] === read) setSnapshots(current => ({ ...current, [section]: value }));
  }, []);
  const update: WorkspaceSnapshots["update"] = useCallback((section, change) => {
    // An older read must not undo changes confirmed by the API.
    versions.current[section]++;
    setSnapshots(current => ({ ...current, [section]: change(current[section]) }));
  }, []);
  const clear = useCallback(() => {
    for (const section of Object.keys(versions.current) as Section[]) versions.current[section]++;
    setSnapshots({});
  }, []);

  useEffect(() => observeSessionChanges(clear), [clear]);

  return <SnapshotsContext.Provider value={{ snapshots, startRead, finishRead, update, clear }}>
    {children}
  </SnapshotsContext.Provider>;
}

export function useWorkspaceSnapshots() {
  const workspace = useContext(SnapshotsContext);
  if (!workspace) throw new Error("Données de l’espace Archi indisponibles.");
  return workspace;
}
