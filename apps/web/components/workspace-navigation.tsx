"use client";

import Link from "next/link";
import type { ConfirmNavigation } from "./navigation-guard";
import { useEffect, useRef, useState } from "react";

const sections = {
  projects: { path: "/projets", label: "Projets", icon: "folder-icon" },
  references: { path: "/references", label: "Références", icon: "reference-icon" },
  settings: { path: "/parametres", label: "Paramètres", icon: "settings-icon" },
};

export function WorkspaceNavigation({ section, atRoot, signingOut, onSignOut, confirmNavigation }: {
  section: keyof typeof sections;
  atRoot: boolean;
  signingOut: boolean;
  onSignOut: () => void;
  confirmNavigation: ConfirmNavigation;
}) {
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!expanded) return;
    function dismissOutside(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Element && !sidebar.current?.contains(target) && !target.closest("dialog[open]")) setExpanded(false);
    }
    document.addEventListener("pointerdown", dismissOutside);
    return () => document.removeEventListener("pointerdown", dismissOutside);
  }, [expanded]);

  return <aside ref={sidebar} className="sidebar" onBlur={event => {
    const next = event.relatedTarget;
    if (expanded && next instanceof Element && !event.currentTarget.contains(next) && !next.closest("dialog[open]")) setExpanded(false);
  }} onKeyDown={event => {
    if (event.key !== "Escape" || !expanded || !toggle.current?.getClientRects().length) return;
    event.preventDefault();
    setExpanded(false);
    toggle.current.focus();
  }}>
    <span className="brand">Archi</span>
    <button ref={toggle} type="button" className="secondary workspace-menu" aria-expanded={expanded}
      aria-controls="workspace-navigation" onClick={() => setExpanded(open => !open)}>
      Menu <span aria-hidden="true">·</span> {sections[section].label}
    </button>
    <nav id="workspace-navigation" className="workspace-nav" aria-label="Navigation principale"
      data-expanded={expanded || undefined}>
      {Object.entries(sections).map(([key, item]) => <Link key={key} href={item.path} className="workspace-link" onNavigate={event => {
        if (confirmNavigation(event)) setExpanded(false);
      }}
        aria-current={key === section ? (atRoot ? "page" : "location") : undefined}>
        <span className={item.icon} aria-hidden="true" />{item.label}
      </Link>)}
      <button type="button" className="secondary workspace-sign-out workspace-sign-out-in-menu"
        disabled={signingOut} onClick={onSignOut}>Se déconnecter</button>
    </nav>
    <button type="button" className="secondary workspace-sign-out workspace-sign-out-direct"
      disabled={signingOut} onClick={onSignOut}>Se déconnecter</button>
  </aside>;
}
