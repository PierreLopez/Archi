import type { ReactNode, Ref } from "react";

export function WorkspaceScroll({ label, children, ref }: { label: string; children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  return <div className="workspace-scroll" role="region" aria-label={label} tabIndex={0} ref={ref}>{children}</div>;
}
