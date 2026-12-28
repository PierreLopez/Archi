"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { announceSessionChange } from "./session";

function AuthPanel({ title, children }: { title: string; children: ReactNode }) {
  return <main className="auth-page">
    <header className="brand">Archi</header>
    <div className="workspace-scroll">
      <section className="auth-panel">
        <h1>{title}</h1>
        {children}
      </section>
    </div>
  </main>;
}

export function SignInForm({ destination, activated }: { destination: string; activated: boolean }) {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  useEffect(() => { setReady(true); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setNotice("");
    try {
      const result = await fetch("/api/auth/sign-in", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      });
      if (result.ok) {
        announceSessionChange();
        window.location.replace(destination);
        return;
      }
      setNotice(result.status === 401 ? "Adresse e-mail ou mot de passe incorrect."
        : result.status === 429 ? "Trop de tentatives. Réessayez dans quelques minutes."
        : "Connexion indisponible. Réessayez dans un instant.");
    } catch {
      setNotice("Connexion indisponible. Réessayez dans un instant.");
    } finally {
      setBusy(false);
    }
  }

  return <AuthPanel title="Connexion">
    <p>Accès sur invitation uniquement.</p>
    {activated && <p role="status">Votre compte est activé. Vous pouvez vous connecter.</p>}
    <form method="post" onSubmit={submit}>
      <label>Adresse e-mail<input name="email" type="email" autoComplete="username" required /></label>
      <label>Mot de passe<input name="password" type="password" autoComplete="current-password" required /></label>
      {notice && <p role="alert">{notice}</p>}
      <button disabled={!ready || busy}>{busy ? "Connexion…" : "Se connecter"}</button>
    </form>
    <p className="auth-help">Mot de passe oublié ou invitation perdue ? Contactez votre administrateur Archi.</p>
  </AuthPanel>;
}

export function ActivationForm() {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = form.get("password");
    if (password !== form.get("confirmation")) {
      setNotice("Les deux mots de passe doivent être identiques.");
      return;
    }
    const token = new URLSearchParams(location.hash.slice(1)).get("token_hash");
    setBusy(true);
    setNotice("");
    try {
      const result = await fetch("/api/auth/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token_hash: token, password }),
      });
      if (result.ok) {
        window.location.replace("/?active=1");
        return;
      }
      const details = await result.json().catch(() => null);
      if (details?.retry_with_session) history.replaceState(null, "", "/activation");
      setNotice(result.status === 401 ? "Cette invitation est invalide ou expirée. Demandez une nouvelle invitation."
        : result.status === 422 ? "Ce mot de passe a été refusé. Choisissez-en un autre."
        : "Activation indisponible. Réessayez dans un instant.");
    } catch {
      setNotice("Activation indisponible. Réessayez dans un instant.");
    } finally {
      setBusy(false);
    }
  }

  return <AuthPanel title="Activer votre compte">
    <p>Choisissez le mot de passe de votre espace Archi.</p>
    <form method="post" onSubmit={submit}>
      <label>Nouveau mot de passe
        <input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={72}
          aria-describedby="password-help" required />
      </label>
      <p className="help" id="password-help">12 caractères minimum.</p>
      <label>Confirmer le mot de passe
        <input name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={72} required />
      </label>
      {notice && <p role="alert">{notice}</p>}
      <button disabled={busy}>{busy ? "Activation…" : "Activer mon compte"}</button>
    </form>
  </AuthPanel>;
}
