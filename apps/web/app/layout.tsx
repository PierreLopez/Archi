import type { ReactNode } from "react";
import "./style.css";

export const metadata = {
  title: "Archi — Estimation de travaux",
  description: "Espace privé d’estimation de travaux et d’honoraires.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="fr"><body>{children}</body></html>;
}
