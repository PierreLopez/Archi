"use client";

import { useRef, useState } from "react";

const sections = {
  projects: { path: "/projets", label: "Projets", icon: "folder-icon" },
  references: { path: "/references", label: "Références", icon: "reference-icon" },
  settings: { path: "/parametres", label: "Paramètres", icon: "settings-icon" },
};

export function WorkspaceNavigation({ section, atRoot, signingOut, onSignOut }: {
  section: keyof typeof sections;
  atRoot: boolean;
  signingOut: boolean;
  onSignOut: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);

  return <aside className="sidebar" onKeyDown={event => {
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
      {/* Document navigation preserves the browser warning for unsaved changes. */}
      {Object.entries(sections).map(([key, item]) => <a key={key} href={item.path} className="workspace-link"
        aria-current={key === section ? (atRoot ? "page" : "location") : undefined}>
        <span className={item.icon} aria-hidden="true" />{item.label}
      </a>)}
    </nav>
    <button type="button" className="secondary workspace-sign-out" disabled={signingOut} onClick={onSignOut}>Se déconnecter</button>
  </aside>;
}
