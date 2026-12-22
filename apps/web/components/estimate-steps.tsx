type Step = "project" | "work" | "fees" | "estimate";

const steps = [
  { key: "project", label: "Projet", suffix: "" },
  { key: "work", label: "Travaux", suffix: "/travaux" },
  { key: "lots", label: "Lots", suffix: null },
  { key: "fees", label: "Honoraires", suffix: "/honoraires" },
  { key: "estimate", label: "Estimation", suffix: "/estimation" },
] as const;

export function EstimateSteps({ active, projectId, workComplete = false, feesComplete = false, saving = false }: {
  active: Step; projectId?: string; workComplete?: boolean; feesComplete?: boolean; saving?: boolean;
}) {
  return <nav className="estimate-steps" aria-label="Étapes du brouillon">
    <ol>{steps.map(({ key, label, suffix }, index) => {
      const current = key === active;
      const done = !current && ((key === "project" && !!projectId) || (key === "work" && workComplete) || (key === "fees" && feesComplete));
      const next = projectId && suffix !== null && !current && ((key !== "fees" && key !== "estimate") || (workComplete && !saving));
      const content = <><span className="step-number" aria-hidden="true">{done ? "✓" : index + 1}</span><span>{label}</span></>;
      return <li key={key} data-current={current || undefined} data-done={done || undefined}>
        {next
          ? <a href={`/projets/${projectId}${suffix}`} aria-label={done ? `${label}, terminé` : label}>{content}</a>
          : <span className="step-static" aria-current={current ? "step" : undefined}
              aria-disabled={!current || undefined}>{content}</span>}
      </li>;
    })}</ol>
  </nav>;
}
