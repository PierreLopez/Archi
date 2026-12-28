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
type Cache = Partial<Snapshots>;
type Update<K extends Section> = (current: Snapshots[K] | undefined) => Snapshots[K] | undefined;
type PendingRead = { token: number; changes: ((cache: Cache) => Cache)[] };

type WorkspaceSnapshots = {
  snapshots: Cache;
  startRead: (section: Section) => number;
  cancelRead: (section: Section, token: number) => void;
  finishRead: <K extends Section>(section: K, token: number, value: Snapshots[K]) => void;
  beginUpdate: <K extends Section>(section: K) => (change: Update<K>) => void;
  clearSection: (section: Section) => void;
  clear: () => void;
};

const SnapshotsContext = createContext<WorkspaceSnapshots | null>(null);

export function WorkspaceSnapshotsProvider({ children }: { children: ReactNode }) {
  const [snapshots, setSnapshots] = useState<Cache>({});
  const reads = useRef<Partial<Record<Section, PendingRead>>>({});
  const nextToken = useRef(0);
  const accessVersions = useRef({ projects: 0, references: 0, rules: 0 });

  const startRead = useCallback((section: Section) => {
    const token = ++nextToken.current;
    reads.current[section] = { token, changes: [] };
    return token;
  }, []);
  const cancelRead = useCallback((section: Section, token: number) => {
    if (reads.current[section]?.token === token) delete reads.current[section];
  }, []);
  const finishRead: WorkspaceSnapshots["finishRead"] = useCallback((section, token, value) => {
    const read = reads.current[section];
    if (!read || read.token !== token) return;
    delete reads.current[section];
    setSnapshots(current => read.changes.reduce((data, change) => change(data), { ...current, [section]: value }));
  }, []);
  const beginUpdate: WorkspaceSnapshots["beginUpdate"] = useCallback(section => {
    const access = accessVersions.current[section];
    return change => {
      if (accessVersions.current[section] !== access) return;
      const apply = (current: Cache): Cache => ({ ...current, [section]: change(current[section]) });
      // Merge confirmed changes into a read that was sent before the save completed.
      reads.current[section]?.changes.push(apply);
      setSnapshots(apply);
    };
  }, []);
  const clearSection = useCallback((section: Section) => {
    accessVersions.current[section]++;
    delete reads.current[section];
    setSnapshots(current => ({ ...current, [section]: undefined }));
  }, []);
  const clear = useCallback(() => {
    for (const section of Object.keys(accessVersions.current) as Section[]) accessVersions.current[section]++;
    reads.current = {};
    setSnapshots({});
  }, []);

  useEffect(() => observeSessionChanges(clear), [clear]);

  return <SnapshotsContext.Provider value={{ snapshots, startRead, cancelRead, finishRead, beginUpdate, clearSection, clear }}>
    {children}
  </SnapshotsContext.Provider>;
}

export function useWorkspaceSnapshots() {
  const workspace = useContext(SnapshotsContext);
  if (!workspace) throw new Error("Données de l’espace Archi indisponibles.");
  return workspace;
}
