import { NavigationGuardBoundary } from "../components/navigation-guard";
import { WorkspaceSnapshotsProvider } from "../components/workspace-snapshots";
import type { ReactNode } from "react";
import "./style.css";

export const metadata = {
  title: "Archi — Estimation de travaux",
  description: "Espace privé d’estimation de travaux et d’honoraires.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="fr"><body><NavigationGuardBoundary><WorkspaceSnapshotsProvider>{children}</WorkspaceSnapshotsProvider></NavigationGuardBoundary></body></html>;
}
