"use client";

import Link from "next/link";

import { useEffect, useRef, useState } from "react";
import { conditions, finishLevels, workTypes } from "./work-criteria";

type Money = number | string | null;
export type Costs = { retained_ht?: Money; quotes_ht?: Money; final_ht?: Money };
export type Reference = Costs & {
  id: string; name: string; completed_on?: string | null; area_m2?: Money; initial_ht?: Money;
  municipality?: string | null; department?: string | null; region?: string | null;
  work_type?: string | null; finish_level?: string | null; initial_condition?: string | null;
  lot_costs?: Record<string, Costs>;
};

const money = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const number = new Intl.NumberFormat("fr-FR");
const date = new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" });
const costFields = [
  ["retained_ht", "Budget retenu"], ["quotes_ht", "Devis artisans"], ["final_ht", "Coût final"],
] as const;
const shown = (value: Money | undefined) => value == null ? "—" : money.format(Number(value));

export function ReferenceFacts({ reference }: { reference: Reference }) {
  const values = [
    reference.area_m2 == null ? undefined : `${number.format(Number(reference.area_m2))} m²`,
    [reference.municipality, reference.department, reference.region].filter(Boolean).join(" · "),
    workTypes.find(([value]) => value === reference.work_type)?.[1],
    finishLevels.find(([value]) => value === reference.finish_level)?.[1],
    conditions.find(([value]) => value === reference.initial_condition)?.[1],
  ].filter(Boolean);
  return <div className="reference-facts">
    {values.length > 0 && <span>{values.join(" · ")}</span>}
    {reference.completed_on && <time dateTime={reference.completed_on}>
      {date.format(new Date(reference.completed_on + "T00:00:00Z"))}
    </time>}
  </div>;
}

export function ReferenceCard({ reference }: { reference: Reference }) {
  const selectedCost = [...costFields].reverse().find(([key]) => reference[key] != null);
  return <li className="reference-card">
    <div><h2><Link href={`/references/${reference.id}`}>{reference.name}</Link></h2>
      <ReferenceFacts reference={reference} /></div>
    {selectedCost && <div className="reference-card-price">
      <small>{selectedCost[1]} HT</small><strong>{shown(reference[selectedCost[0]])}</strong>
    </div>}
  </li>;
}

type Detail = { reference: Reference; lot_names: Record<string, string> };

export function ReferenceDetail({ id, login, embedded = false }: { id: string; login: string; embedded?: boolean }) {
  const [detail, setDetail] = useState<Detail>();
  const [error, setError] = useState<string>();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      try {
        const response = await fetch(`/api/references/${id}`, { signal: controller.signal, cache: "no-store" });
        if (response.status === 401) {
          if (embedded) setError("session");
          else window.location.replace(login);
          return;
        }
        if (response.status === 404) { setError("missing"); return; }
        if (!response.ok) throw new Error();
        setDetail(await response.json());
      } catch {
        if (!controller.signal.aborted) setError("failed");
      }
    }
    void read();
    return () => controller.abort();
  }, [id, login, retry, embedded]);

  if (error === "session") return <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>;
  if (error === "missing") return <p role="alert">Référence introuvable.</p>;
  if (error) return <>
    <p role="alert">Impossible de charger cette référence.</p>
    <button className="secondary" type="button" onClick={() => { setError(undefined); setRetry(retry + 1); }}>Réessayer</button>
  </>;
  if (!detail) return <p role="status">Chargement…</p>;

  const { reference, lot_names: names } = detail;
  const rows = Object.entries(reference.lot_costs ?? {}).filter(([, costs]) => costs && typeof costs === "object");
  const totals = [["initial_ht", "Budget initial"], ...costFields] as const;
  const Title = embedded ? "h3" : "h1";
  return <article className="reference-detail">
    <Title>{reference.name}</Title>
    <ReferenceFacts reference={reference} />
    <dl className="reference-totals">
      {totals.filter(([key]) => reference[key] != null).map(([key, label]) => (
        <div key={key}><dt>{label} HT</dt><dd>{shown(reference[key])}</dd></div>
      ))}
    </dl>
    {rows.length > 0 && <div className="reference-table-scroll" tabIndex={0} role="region" aria-label="Coûts par lot HT">
      <table className="reference-table">
        <caption>Coûts par lot HT</caption>
        <thead><tr><th scope="col">Lot</th>{costFields.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}</tr></thead>
        <tbody>{rows.map(([key, costs]) => <tr key={key}>
          <th scope="row">{names[key] ?? key}</th>
          {costFields.map(([field]) => <td key={field}>{shown(costs[field])}</td>)}
        </tr>)}</tbody>
      </table>
    </div>}
  </article>;
}

export function ReferenceDialog({ id, login, onClose }: { id: string; login: string; onClose: () => void }) {
  const element = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = element.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  return <dialog ref={element} className="reference-dialog" aria-label="Chantier de référence" onClose={onClose}>
    <ReferenceDetail id={id} login={login} embedded />
    <form method="dialog" className="flow-actions">
      <button className="secondary" autoFocus>Retour à l’estimation</button>
    </form>
  </dialog>;
}
