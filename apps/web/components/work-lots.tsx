"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ConfirmNavigation } from "./navigation-guard";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { EstimateResult } from "./initial-estimate";

type Item = { id: string; name: string; quantity: string; unit: string; unit_price_ht: string; vat_rate?: string | null };
type Lot = {
  key: string; name: string; amount_ht: string; mode?: "total" | "items"; items?: Item[];
  vat_rate?: string | null; prorate_item_vat?: boolean;
};
type Source = "final" | "quotes" | "retained";
type Reference = { id: string; name: string; date: string | null; source: Source; combined_sources?: Source[] | null };
type Plan = EstimateResult & {
  version: NonNullable<EstimateResult["version"]>; lot_options: Lot[];
  lot_conflict: "references_exceed_budget" | "no_residual_weight" | null;
  lot_catalog?: { key: string; name: string }[];
  lot_references: Record<string, Reference[]>; lots?: Lot[]; lot_plan_initialized?: boolean;
};
type Sheet = { request_id: string; base_version_id: string; lots: Lot[]; comment: string };
type Draft = { base: Lot[]; local: Lot[] };
type LotConflict = { key: string; name: string; local: Lot | undefined };

function mergeDraft(draft: Draft, latest: Lot[]) {
  const local = new Map(draft.local.map(lot => [lot.key, lot]));
  const base = new Map(draft.base.map(lot => [lot.key, lot]));
  const current = new Map(latest.map(lot => [lot.key, lot]));
  const same = (left?: Lot, right?: Lot) => JSON.stringify(lotValues(left)) === JSON.stringify(lotValues(right));
  const conflicts: LotConflict[] = [];
  for (const key of new Set([...base.keys(), ...local.keys()])) {
    const original = base.get(key);
    const edited = local.get(key);
    const recent = current.get(key);
    if (same(original, edited) || same(edited, recent)) continue;
    if (!same(original, recent)) {
      conflicts.push({ key, name: edited?.name ?? original?.name ?? recent?.name ?? key, local: edited });
    } else if (edited) {
      current.set(key, edited);
    } else {
      current.delete(key);
    }
  }
  return { lots: [...current.values()], conflicts };
}


const currency = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
const percentage = new Intl.NumberFormat("fr-FR", { style: "percent", maximumFractionDigits: 4 });
const vatRates = ["0", "0.055", "0.1", "0.2"];
const dateFR = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" });
const sources = { final: "Coût final", quotes: "Devis", retained: "Estimation retenue" };
const zero = BigInt(0);
const thousand = BigInt(1000);
const million = BigInt(1000000);

function scaled(input: string, places: number): bigint {
  const parts = /^(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.exec(input);
  if (!parts) return zero;
  const [, whole, fraction = "", exponent = "0"] = parts;
  const end = whole.length + Number(exponent) + places;
  if (end <= 0 || end > 90) return zero;
  return BigInt((whole + fraction).padEnd(end, "0").slice(0, end));
}

function lotValues(lot?: Lot) {
  if (!lot) return undefined;
  if (lot.mode === "items") {
    return [lot.name.trim(), "items", vatValue(lot.vat_rate), (lot.items ?? []).map(item => [
      item.id, item.name.trim(), scaled(item.quantity, 3).toString(),
      item.unit.trim(), scaled(item.unit_price_ht, 2).toString(), vatValue(item.vat_rate),
    ])];
  }
  return [lot.name.trim(), "total", scaled(lot.amount_ht, 2).toString(), vatValue(lot.vat_rate), Boolean(lot.prorate_item_vat)];
}

function euros(cents: bigint) {
  const digits = cents.toString().padStart(3, "0");
  return currency.formatToParts(BigInt(digits.slice(0, -2))).map(part =>
    part.type === "fraction" ? digits.slice(-2) : part.value,
  ).join("");
}

const itemTotal = (item: Item) => (scaled(item.quantity, 3) * scaled(item.unit_price_ht, 2) + BigInt(500)) / thousand;
const lotTotal = (lot: Lot) => lot.mode === "items" ?
  (lot.items ?? []).reduce((sum, item) => sum + itemTotal(item), zero) : scaled(lot.amount_ht, 2);

const vatValue = (rate?: string | null) => rate == null ? "" : String(Number(rate));
const vatLabel = (rate: string) => percentage.format(Number(rate));

function VatSelect({ label, value, inherited, onChange }: {
  label: string; value?: string | null; inherited: string; onChange: (rate: string | null) => void;
}) {
  const selected = vatValue(value);
  const options = selected && !vatRates.includes(selected) ? [...vatRates, selected] : vatRates;
  return <label>{label}
    <select className="archi-select" value={selected} onChange={event => onChange(event.target.value || null)}>
      <option value="">{inherited}</option>
      {options.map(rate => <option key={rate} value={rate}>{vatLabel(rate)}</option>)}
    </select>
  </label>;
}

function LotRow({ lot, projectVat, references, onUpdate, onRemove }: {
  lot: Lot; projectVat?: string; references: Reference[]; onUpdate: (lot: Lot) => void; onRemove: () => void;
}) {
  const items = lot.items ?? [];
  const detailed = lot.mode === "items";
  const lotVat = lot.vat_rate ?? projectVat;

  function addItem() {
    onUpdate({ ...lot, mode: "items", items: [...items, {
      id: crypto.randomUUID(), name: "", quantity: "1", unit: "", unit_price_ht: "0",
    }] });
  }

  return <details className="work-lot">
    <summary><span>{lot.name}</span><strong>{euros(lotTotal(lot))}</strong></summary>
    <div className="work-lot-body">
      <label>Mode de saisie
        <select className="archi-select" value={detailed ? "items" : "total"}
          onChange={event => {
            if (event.target.value === "items" && items.length === 0) addItem();
            else onUpdate({ ...lot, mode: event.target.value as Lot["mode"], prorate_item_vat: false });
          }}>
          <option value="total">Montant global</option>
          <option value="items">Postes détaillés</option>
        </select>
      </label>
      {detailed ? <>
        {items.map((item, index) => {
          const setItem = (change: Partial<Item>) => onUpdate({
            ...lot, items: items.map(existing => existing.id === item.id ? { ...existing, ...change } : existing),
          });
          return <div key={item.id} className="lot-item-row" role="group" aria-label={`Poste ${index + 1}`}>
            <label>Poste<input required value={item.name} maxLength={120} onChange={event => setItem({ name: event.target.value })} /></label>
            <label>Quantité<input type="number" inputMode="decimal" min="0.001" max="999999999.999"
              step="0.001" required value={item.quantity} onChange={event => setItem({ quantity: event.target.value })} /></label>
            <label>Unité<input value={item.unit} placeholder="m², u." maxLength={16} onChange={event => setItem({ unit: event.target.value })} /></label>
            <label>Prix unitaire HT<input type="number" inputMode="decimal" min="0" max="999999999999.99"
              step="0.01" required value={item.unit_price_ht} onChange={event => setItem({ unit_price_ht: event.target.value })} /></label>
            <div className="lot-item-total"><strong>{euros(itemTotal(item))}</strong>
              <button type="button" className="secondary" aria-label={`Supprimer le poste ${index + 1}`}
                onClick={() => onUpdate({ ...lot, items: items.filter(existing => item.id !== existing.id) })}>×</button></div>
          </div>;
        })}
        <button type="button" className="secondary" onClick={addItem} disabled={items.length >= 100}>Ajouter un poste</button>
        {items.length === 0 && <p className="fee-hint">Ajoutez un poste pour enregistrer ce lot en mode détaillé.</p>}
      </> : <label>Montant du lot HT
        <input type="number" inputMode="decimal" min="0" max="9999999999999999999999.99" step="0.01"
          required value={lot.amount_ht} onChange={event => onUpdate({ ...lot, amount_ht: event.target.value })} />
      </label>}
      <details className="estimate-sources lot-vat">
        <summary>TVA du lot{lot.prorate_item_vat || (detailed && items.some(item => item.vat_rate != null && vatValue(item.vat_rate) !== vatValue(lotVat)))
          ? " · par poste" : lotVat != null && ` · ${vatLabel(lotVat)}`}</summary>
        <div className="lot-vat-fields">
          <VatSelect label="Taux du lot" value={lot.vat_rate} onChange={rate => onUpdate({ ...lot, vat_rate: rate })}
            inherited={projectVat == null ? "Taux du projet" : `Taux du projet (${vatLabel(projectVat)})`} />
          {!detailed && lot.prorate_item_vat && <>
            <p className="fee-hint">La TVA suit la répartition des derniers postes détaillés.</p>
            <button type="button" className="secondary" onClick={() => onUpdate({ ...lot, prorate_item_vat: false })}>
              Appliquer le taux du lot au total
            </button>
          </>}
          {detailed && items.map((item, index) => <VatSelect key={item.id} label={`TVA · ${item.name.trim() || `Poste ${index + 1}`}`}
            value={item.vat_rate} inherited={lotVat == null ? "Taux du lot" : `Taux du lot (${vatLabel(lotVat)})`}
            onChange={rate => onUpdate({ ...lot, items: items.map(existing => existing.id === item.id
              ? { ...existing, vat_rate: rate } : existing) })} />)}
        </div>
      </details>
      {references.length > 0 && <ul className="lot-references">
        {references.slice(0, 3).map(reference => <li key={reference.id}>{reference.name}
          {reference.date && ` · ${dateFR.format(new Date(reference.date + "T00:00:00Z"))}`} · {(reference.combined_sources ?? [reference.source]).map(source => sources[source]).join(" + ")}</li>)}
      </ul>}
      <button type="button" className="secondary" onClick={onRemove} aria-label={`Retirer le lot ${lot.name}`}>Retirer le lot</button>
    </div>
  </details>;
}

export function WorkLots({ projectId, login, onDirtyChange, showSavedEstimate, confirmNavigation }: {
  projectId: string; login: string; onDirtyChange: (dirty: boolean) => void;
  showSavedEstimate: (result: EstimateResult) => void;
  confirmNavigation: ConfirmNavigation;
}) {
  const router = useRouter();
  const endpoint = `/api/projects/${projectId}/initial-estimate`;
  const resultUrl = `/projets/${projectId}/estimation`;
  const [plan, setPlan] = useState<Plan>();
  const [lots, setLots] = useState<Lot[]>([]);
  const [comment, setComment] = useState("");
  const [conflicts, setConflicts] = useState<LotConflict[]>([]);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string>();
  const attempted = useRef<Sheet | undefined>(undefined);
  const editing = dirty || Boolean(attempted.current && busy);

  useEffect(() => {
    onDirtyChange(editing);
    if (!editing) return;
    function protect(event: BeforeUnloadEvent) { event.preventDefault(); }
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [editing, onDirtyChange]);

  const request = useCallback(async (sheet?: Sheet, draft?: Draft, signal?: AbortSignal) => {
    setBusy(true);
    setError(undefined);
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Archi-Versions": "true" },
        body: JSON.stringify(sheet ? { lot_sheet: sheet } : {}), signal,
      });
      if (response.status === 401) { setError("session"); return; }
      if (!response.ok) {
        const payload = await response.json().catch(() => undefined);
        setError(payload?.detail?.code ?? (response.status === 422 ? "invalid" : "unavailable"));
        return;
      }
      const next: Plan = await response.json();
      setPlan(next);
      if (sheet) {
        setDirty(false);
        attempted.current = undefined;
        return next;
      }
      if (draft) {
        const merged = mergeDraft(draft, next.lot_options);
        setLots(merged.lots);
        setConflicts(merged.conflicts);
      } else {
        setLots(next.lot_options);
      }
    } catch {
      if (!signal?.aborted) setError("unavailable");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [endpoint]);

  const [saved, setSaved] = useState<EstimateResult>();
  useEffect(() => {
    const controller = new AbortController();
    void request(undefined, undefined, controller.signal);
    return () => controller.abort();
  }, [request]);
  useEffect(() => {
    if (!saved || busy) return;
    showSavedEstimate(saved);
    setSaved(undefined);
  }, [saved, busy, showSavedEstimate]);

  function update(next: Lot[]) {
    setLots(next);
    setDirty(true);
    attempted.current = undefined;
  }

  function addLot() {
    if (!name.trim() || lots.length >= 60) return;
    const matches = (lot: { name: string }) => lot.name.toLocaleLowerCase("fr") === name.trim().toLocaleLowerCase("fr");
    const proposed = plan?.lot_options.find(matches);
    const known = proposed ?? plan?.lot_catalog?.find(matches);
    if (lots.some(lot => matches(lot) || known?.key === lot.key)) return;
    update([...lots, proposed ?? {
      key: known?.key ?? crypto.randomUUID(), name: known?.name ?? name.trim(), amount_ht: "0", mode: "total", items: [],
    }]);
    setName("");
    setAdding(false);
  }

  const budget = lots.reduce((total, lot) => total + lotTotal(lot), zero);
  const manual = plan?.fees?.settings.mode === "manual";
  const rate = plan?.fees?.effective_rate;
  const changeInConflict = plan?.lot_options.some(lot => {
    const edited = lots.find(item => item.key === lot.key);
    return !edited || lotTotal(edited) !== lotTotal(lot);
  }) || plan?.lot_options.length !== lots.length;
  const blocked = Boolean(plan?.lot_conflict && !changeInConflict);
  const invalidDetail = lots.some(lot => lot.mode === "items" && !lot.items?.length);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!plan || busy || invalidDetail || blocked || conflicts.length || error === "draft_changed") return;
    if (!dirty && (plan.lot_plan_initialized || plan.lots?.length)) {
      router.push(resultUrl);
      return;
    }
    const sheet = attempted.current ?? {
      request_id: crypto.randomUUID(), base_version_id: plan.version.id,
      lots: lots.map(lot => lot.mode === "items" ? lot : { ...lot, items: [] }), comment,
    };
    attempted.current = sheet;
    void request(sheet).then(result => { if (result) setSaved(result); });
  }

  return <section className="work-lots" aria-labelledby="lots-title">
    <h2 id="lots-title">Lots concernés</h2>
    <p className="flow-caption">Étape 3 sur 4</p>
    {!plan && busy && <p role="status">Chargement des lots…</p>}
    {error === "session" && <p role="alert">Votre session a expiré. <a href={login}>Se reconnecter</a></p>}
    {error === "criteria_missing" && <p role="alert">Complétez d’abord <Link href={`/projets/${projectId}/travaux`} onNavigate={confirmNavigation}>les critères des travaux</Link>.</p>}
    {error === "tariff_missing" && <p role="alert">Saisissez d’abord un tarif dans <Link href={resultUrl} onNavigate={confirmNavigation}>l’estimation</Link>.</p>}
    {error === "draft_changed" && <div className="fee-decision">
      <p role="alert">Le projet a changé. Vérifiez la version actuelle avant de réessayer votre correction.</p>
      <button type="button" className="secondary" disabled={busy} onClick={() => {
        attempted.current = undefined;
        setDirty(true);
        void request(undefined, plan ? { base: plan.lot_options, local: lots } : undefined);
      }}>Reprendre ma saisie sur la version actuelle</button>
    </div>}
    {conflicts.length > 0 && <div className="fee-decision">
      <p role="alert">Lots modifiés aussi dans une autre version : {conflicts.map(conflict => conflict.name).join(", ")}.</p>
      <button type="button" className="secondary" onClick={() => { setConflicts([]); }}>Garder la dernière version pour ces lots</button>
      <button type="button" className="secondary" onClick={() => {
        const kept = new Map(lots.map(lot => [lot.key, lot]));
        for (const conflict of conflicts) {
          if (conflict.local) kept.set(conflict.key, conflict.local);
          else kept.delete(conflict.key);
        }
        update([...kept.values()]);
        setConflicts([]);
      }}>Garder ma saisie pour ces lots</button>
    </div>}
    {error === "unavailable" && <p role="alert">{plan ? "Version non confirmée. Votre saisie est toujours disponible." : "Impossible de charger les lots."}</p>}
    {error === "unavailable" && !plan && <button type="button" className="secondary" disabled={busy}
      onClick={() => { void request(); }}>Réessayer</button>}
    {error === "invalid" && <p role="alert">Vérifiez les libellés, quantités et montants saisis.</p>}
    {(blocked || error === "lot_allocation") && <p role="alert" className="fee-decision">
      {plan?.lot_conflict === "references_exceed_budget" ? "Les coûts des références dépassent le budget." : "La répartition proposée ne couvre pas le budget."}
      {" Ajustez les lots avant d’enregistrer."}
    </p>}
    {plan && <form onSubmit={submit} onInvalid={event => {
      const details = (event.target as HTMLElement).closest("details");
      if (details) details.open = true;
    }}>
      <fieldset className="work-lots-fields" disabled={busy || conflicts.length > 0}>
        <div className="work-lot-list">
          {lots.map(lot => <LotRow key={lot.key} lot={lot} projectVat={plan.vat_rate}
            references={Array.isArray(plan.lot_references[lot.key]) ? plan.lot_references[lot.key] : []}
            onUpdate={change => update(lots.map(existing => existing.key === lot.key ? change : existing))}
            onRemove={() => update(lots.filter(existing => existing.key !== lot.key))} />)}
        </div>
        {lots.length === 0 && <p>Aucun lot.</p>}
        {adding ? <div className="add-lot">
          <label>Nom du lot<input list="standard-lots" maxLength={120} value={name}
            onChange={event => setName(event.target.value)} /></label>
          <datalist id="standard-lots">
            {plan.lot_catalog?.filter(candidate => !lots.some(lot => lot.key === candidate.key)).map(lot =>
              <option key={lot.key} value={lot.name} />)}
          </datalist>
          <button type="button" onClick={addLot} disabled={!name.trim() || lots.some(lot => lot.name.toLocaleLowerCase("fr") === name.trim().toLocaleLowerCase("fr"))}>Ajouter</button>
          <button type="button" className="secondary" onClick={() => { setAdding(false); setName(""); }}>Annuler</button>
        </div> : <button className="secondary" type="button" disabled={lots.length >= 60} onClick={() => setAdding(true)}>Ajouter un lot</button>}
        <dl className="lot-budget" aria-live="polite">
          <div><dt>Budget travaux HT</dt><dd>{euros(budget)}</dd></div>
          {plan.fees && <div><dt>Honoraires HT</dt><dd>{manual ?
            budget === scaled(plan.budget_ht, 2) && plan.fees.amount_ht ? euros(scaled(plan.fees.amount_ht, 2)) : "Forfait à confirmer"
            : rate ? euros((budget * scaled(rate, 6) + BigInt(500000)) / million) : "À calculer"}</dd></div>}
        </dl>
        <details className="lot-comment">
          <summary>Ajouter un motif</summary>
          <label>Motif de la correction <textarea rows={2} maxLength={1000} value={comment}
            onChange={event => { setComment(event.target.value); setDirty(true); attempted.current = undefined; }} /></label>
        </details>
        <div className="flow-actions">
          <button type="submit" disabled={invalidDetail || blocked || conflicts.length > 0 || error === "draft_changed"}>
            {busy ? "Enregistrement…" : error === "unavailable" && attempted.current ? "Réessayer l’enregistrement" : "Voir l’estimation"} <span aria-hidden="true">→</span>
          </button>
        </div>
      </fieldset>
    </form>}
  </section>;
}
