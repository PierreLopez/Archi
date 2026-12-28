"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ConfirmNavigation } from "./navigation-guard";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { EstimateResult } from "./initial-estimate";
import { WorkspaceScroll } from "./workspace-scroll";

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
export type LotDeparture = { href?: string; leave: () => void };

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

function LotRow({ lot, projectVat, references, onUpdate, open, onToggle }: {
  lot: Lot; projectVat?: string; references: Reference[]; onUpdate: (lot: Lot) => void;
  open: boolean; onToggle: (open: boolean) => void;
}) {
  const items = lot.items ?? [];
  const detailed = lot.mode === "items";
  const lotVat = lot.vat_rate ?? projectVat;

  function addItem() {
    onUpdate({ ...lot, mode: "items", items: [...items, {
      id: crypto.randomUUID(), name: "", quantity: "1", unit: "", unit_price_ht: "0",
    }] });
  }

  return <details className="work-lot" open={open} onToggle={event => {
    if (event.target === event.currentTarget) onToggle(event.currentTarget.open);
  }}>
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
    </div>
  </details>;
}

export function WorkLots({ projectId, login, onDirtyChange, departure, onCancelDeparture, suspended,
  showSavedEstimate, confirmNavigation }: {
  projectId: string; login: string; onDirtyChange: (dirty: boolean) => void;
  departure?: LotDeparture; onCancelDeparture: () => void;
  suspended: boolean;
  showSavedEstimate: (result: EstimateResult) => void;
  confirmNavigation: ConfirmNavigation;
}) {
  const router = useRouter();
  const endpoint = `/api/projects/${projectId}/initial-estimate`;
  const resultUrl = `/projets/${projectId}/estimation`;
  const [plan, setPlan] = useState<Plan>();
  const [lots, setLots] = useState<Lot[]>([]);
  const [excludedKeys, setExcludedKeys] = useState<string[]>([]);
  const [comment, setComment] = useState("");
  const [conflicts, setConflicts] = useState<LotConflict[]>([]);
  const [name, setName] = useState("");
  const [adding, setAdding] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string>();
  const attempted = useRef<Sheet | undefined>(undefined);
  const openLots = useRef(new Set<string>());
  const form = useRef<HTMLFormElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const pendingLotName = Boolean(adding && name.trim());
  const editing = dirty || pendingLotName || Boolean(attempted.current && busy);

  useEffect(() => {
    onDirtyChange(editing);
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
      setExcludedKeys([]);
    } catch {
      if (!signal?.aborted) setError("unavailable");
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }, [endpoint]);

  const [exit, setExit] = useState<() => void>();
  useEffect(() => {
    const controller = new AbortController();
    void request(undefined, undefined, controller.signal);
    return () => controller.abort();
  }, [request]);
  useEffect(() => {
    if (!exit || busy || suspended) return;
    setExit(undefined);
    exit();
  }, [exit, busy, suspended]);
  useEffect(() => {
    const element = dialog.current;
    if (departure && element && !element.open) element.showModal();
    if (!departure && element?.open) element.close();
  }, [departure]);

  function closeDeparture() {
    dialog.current?.close();
    onCancelDeparture();
  }

  function markDirty() {
    setDirty(true);
    onDirtyChange(true);
    attempted.current = undefined;
  }

  function update(next: Lot[]) {
    setLots(next);
    markDirty();
  }

  function toggleLot(key: string, included: boolean) {
    setExcludedKeys(keys => included ? keys.filter(item => item !== key) : [...keys, key]);
    markDirty();
  }

  function addLot() {
    if (!name.trim() || includedLots.length >= 60) return;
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

  const includedLots = lots.filter(lot => !excludedKeys.includes(lot.key));
  const budget = includedLots.reduce((total, lot) => total + lotTotal(lot), zero);
  const manual = plan?.fees?.settings.mode === "manual";
  const rate = plan?.fees?.effective_rate;
  const changeInConflict = plan?.lot_options.some(lot => {
    const edited = includedLots.find(item => item.key === lot.key);
    return !edited || lotTotal(edited) !== lotTotal(lot);
  }) || plan?.lot_options.length !== includedLots.length;
  const blocked = Boolean(plan?.lot_conflict && !changeInConflict);
  const invalidDetail = includedLots.some(lot => lot.mode === "items" && !lot.items?.length);
  const canSave = Boolean(plan && !busy && !invalidDetail && !blocked && !conflicts.length
    && error !== "draft_changed" && !pendingLotName);
  const needsVersion = Boolean(dirty || (!plan?.lot_plan_initialized && !plan?.lots?.length));

  function goToEstimate(result?: EstimateResult) {
    if (result) showSavedEstimate(result);
    else router.push(resultUrl);
  }

  function saveAndLeave(leave: (result?: EstimateResult) => void) {
    if (!plan || !canSave) return;
    if (!needsVersion) {
      leave();
      return;
    }
    const sheet = attempted.current ?? {
      request_id: crypto.randomUUID(), base_version_id: plan.version.id,
      lots: includedLots.map(lot => lot.mode === "items" ? lot : { ...lot, items: [] }), comment,
    };
    attempted.current = sheet;
    void request(sheet).then(result => {
      if (result) setExit(() => () => leave(result));
    });
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    saveAndLeave(goToEstimate);
  }

  function discardAndLeave(leave: () => void) {
    closeDeparture();
    setDirty(false);
    setLots(plan?.lot_options ?? []);
    setExcludedKeys([]);
    setConflicts([]);
    setComment("");
    setName("");
    setAdding(false);
    attempted.current = undefined;
    setExit(() => leave);
  }

  if (suspended) return null;

  const feedback = <>
    {!plan && busy && <p role="status">Chargement des lots…</p>}
    {error === "session" && <p role="alert">Votre session a expiré.{" "}
      <a href={login} target="_blank" rel="noopener">Se reconnecter dans un autre onglet</a>
      {plan && " puis réessayez l’enregistrement."}
    </p>}
    {error === "criteria_missing" && <p role="alert">Complétez d’abord <Link href={`/projets/${projectId}/travaux`} onNavigate={confirmNavigation}>les critères des travaux</Link>.</p>}
    {error === "tariff_missing" && <p role="alert">Saisissez d’abord un tarif dans <Link href={resultUrl} onNavigate={confirmNavigation}>l’estimation</Link>.</p>}
    {error === "draft_changed" && <div className="fee-decision">
      <p role="alert">Le projet a changé. Vérifiez la version actuelle avant de réessayer votre correction.</p>
      <button type="button" className="secondary" disabled={busy} onClick={() => {
        markDirty();
        void request(undefined, plan ? { base: plan.lot_options, local: includedLots } : undefined);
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
    {(error === "unavailable" || error === "session") && !plan && <button type="button" className="secondary" disabled={busy}
      onClick={() => { void request(); }}>Réessayer</button>}
    {error === "invalid" && <p role="alert">Vérifiez les libellés, quantités et montants saisis.</p>}
    {(blocked || error === "lot_allocation") && <p role="alert" className="fee-decision">
      {plan?.lot_conflict === "references_exceed_budget" ? "Les coûts des références dépassent le budget." : "La répartition proposée ne couvre pas le budget."}
      {" Ajustez les lots avant d’enregistrer."}
    </p>}
  </>;

  return <section className="work-lots workspace-stack" aria-labelledby="lots-title">
    {plan && (error || blocked || conflicts.length > 0) && <div className="workspace-chrome">{feedback}</div>}
    <form className="workspace-stack" ref={form} onSubmit={submit} onInvalid={event => {
      let details = (event.target as HTMLElement).closest("details");
      while (details) {
        details.open = true;
        details = details.parentElement?.closest("details") ?? null;
      }
    }}>
      <WorkspaceScroll label="Lots et postes de travaux">
        <h2 id="lots-title">Lots concernés</h2>
        <p className="flow-caption">Étape 3 sur 4</p>
        {!plan && feedback}
        {plan && <fieldset className="work-lots-fields" disabled={busy || conflicts.length > 0}>
          {lots.length > 0 && <p className="lot-scope-hint">Décochez les lots hors périmètre.</p>}
          <div className="work-lot-list">
            {lots.map(lot => {
              const included = !excludedKeys.includes(lot.key);
              return <div key={lot.key} className="work-lot-entry">
                <label className="work-lot-toggle">
                  <input type="checkbox" checked={included} disabled={!included && includedLots.length >= 60}
                    onChange={event => toggleLot(lot.key, event.target.checked)} />
                  <span className="visually-hidden">Inclure le lot {lot.name}</span>
                </label>
                {included ? <LotRow lot={lot} projectVat={plan.vat_rate} open={openLots.current.has(lot.key)}
                  onToggle={open => {
                    if (open) openLots.current.add(lot.key);
                    else openLots.current.delete(lot.key);
                  }}
                  references={Array.isArray(plan.lot_references[lot.key]) ? plan.lot_references[lot.key] : []}
                  onUpdate={change => update(lots.map(existing => existing.key === lot.key ? change : existing))}
                /> : <div className="work-lot-excluded"><span>{lot.name}</span><small>Exclu</small></div>}
              </div>;
            })}
          </div>
          {lots.length === 0 && <p>Aucun lot.</p>}
          {adding ? <div className="add-lot">
            <label>Nom du lot<input list="standard-lots" maxLength={120} value={name}
              onChange={event => {
                const nextName = event.target.value;
                setName(nextName);
                onDirtyChange(dirty || Boolean(nextName.trim()));
              }}
              onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                addLot();
              }} /></label>
            <datalist id="standard-lots">
              {plan.lot_catalog?.filter(candidate => !lots.some(lot => lot.key === candidate.key)).map(lot =>
                <option key={lot.key} value={lot.name} />)}
            </datalist>
            <button type="button" onClick={addLot} disabled={!name.trim() || lots.some(lot => lot.name.toLocaleLowerCase("fr") === name.trim().toLocaleLowerCase("fr"))}>Ajouter</button>
            <button type="button" className="secondary" onClick={() => {
              setAdding(false);
              setName("");
              onDirtyChange(dirty);
            }}>Annuler</button>
          </div> : <button className="secondary" type="button" disabled={includedLots.length >= 60} onClick={() => setAdding(true)}>Ajouter un lot</button>}
          <details className="lot-comment">
            <summary>Ajouter un motif</summary>
            <label>Motif de la correction <textarea rows={2} maxLength={1000} value={comment}
              onChange={event => { setComment(event.target.value); markDirty(); }} /></label>
          </details>
        </fieldset>}
      </WorkspaceScroll>
      {plan && <footer className="workspace-footer lot-footer">
        <dl className="lot-budget" aria-live="polite">
          <div><dt>Budget travaux HT</dt><dd>{euros(budget)}</dd></div>
          {plan.fees && <div><dt>Honoraires HT</dt><dd>{manual ?
            budget === scaled(plan.budget_ht, 2) && plan.fees.amount_ht ? euros(scaled(plan.fees.amount_ht, 2)) : "Forfait à confirmer"
            : rate ? euros((budget * scaled(rate, 6) + BigInt(500000)) / million) : "À calculer"}</dd></div>}
        </dl>
        <div className="flow-actions">
          <button type="submit" disabled={!canSave}>
            {busy ? "Enregistrement…" : (error === "unavailable" || error === "session") && attempted.current ? "Réessayer l’enregistrement"
              : needsVersion ? "Enregistrer et voir l’estimation" : "Voir l’estimation"} <span aria-hidden="true">→</span>
          </button>
        </div>
      </footer>}
    </form>
    <dialog ref={dialog} className="reference-dialog project-delete-dialog" aria-labelledby="lot-departure-title"
      aria-describedby="lot-departure-message" onCancel={event => { event.preventDefault(); closeDeparture(); }}>
      <h2 id="lot-departure-title">Modifications des lots</h2>
      <p id="lot-departure-message">{pendingLotName
        ? "Ajoutez le lot en cours ou annulez sa saisie pour pouvoir enregistrer."
        : "Enregistrez la saisie pour la retrouver dans l’estimation."}</p>
      <div className="flow-actions">
        <button type="button" className="secondary" autoFocus onClick={closeDeparture}>Rester sur les lots</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => {
          if (departure) discardAndLeave(departure.leave);
        }}>Quitter sans enregistrer</button>
        <button type="button" disabled={!canSave} onClick={() => {
          closeDeparture();
          if (departure && form.current?.reportValidity()) {
            saveAndLeave(departure.href === resultUrl ? goToEstimate : departure.leave);
          }
        }}>Enregistrer et quitter</button>
      </div>
    </dialog>
  </section>;
}
