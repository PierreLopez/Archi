type Step = "project" | "work" | "lots" | "estimate";

const steps = [
  { key: "project", label: "Projet", suffix: "/informations" },
  { key: "work", label: "Travaux", suffix: "/travaux" },
  { key: "lots", label: "Lots", suffix: "/lots" },
  { key: "estimate", label: "Estimation", suffix: "/estimation" },
] as const;

export function EstimateSteps({ active, projectId, workComplete = false, saving = false }: {
  active: Step; projectId?: string; workComplete?: boolean; saving?: boolean;
}) {
  return <nav className="estimate-steps" aria-label="Étapes du brouillon">
    <ol>{steps.map(({ key, label, suffix }, index) => {
      const current = key === active;
      const done = !current && ((key === "project" && !!projectId) || (key === "work" && workComplete));
      const next = projectId && !current && ((key !== "lots" && key !== "estimate") || (workComplete && !saving));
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
