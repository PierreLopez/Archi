"use client";

import { useState, type FormEvent } from "react";

type Project = { id: string; name: string; area_m2: number };

export default function Home() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setLoading(true);
    try {
      const session = await fetch("/api/auth/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      });
      if (session.status === 401) {
        setError("Adresse e-mail ou mot de passe incorrect.");
        return;
      }
      if (!session.ok) throw new Error();
      const { access_token } = await session.json();
      const result = await fetch("/api/projects", {
        cache: "no-store",
        headers: { Authorization: `Bearer ${access_token}` },
      });
      if (!result.ok) throw new Error();
      setProjects(await result.json());
    } catch {
      setError("Le service est momentanément indisponible. Réessayez dans un instant.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main>
      <header><span>Archi</span><p>Estimation de travaux et d’honoraires</p></header>
      {projects === null ? (
        <section>
          <h1>Connexion</h1>
          <p>Accédez à votre espace avec le compte créé sur invitation.</p>
          <form method="post" onSubmit={signIn}>
            <label>Adresse e-mail<input name="email" type="email" autoComplete="username" required /></label>
            <label>Mot de passe<input name="password" type="password" autoComplete="current-password" required /></label>
            <button type="submit" disabled={loading}>{loading ? "Connexion…" : "Se connecter"}</button>
            {error && <p role="alert">{error}</p>}
          </form>
        </section>
      ) : (
        <section>
          <h1>Vos projets</h1>
          {projects.length === 0 ? <p>Aucun projet enregistré.</p> : (
            <ul>{projects.map((project) => <li key={project.id}>{project.name} · {project.area_m2} m²</li>)}</ul>
          )}
          <button type="button" onClick={() => setProjects(null)}>Se déconnecter</button>
        </section>
      )}
    </main>
  );
}
