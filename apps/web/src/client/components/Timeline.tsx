import type { JourneyStepState } from "@dito/model";

export function Timeline(props: { steps: Array<{ id: string; label: string; state: JourneyStepState }> }) {
  const current = props.steps.find((step) => step.state === "current");
  const index = current ? props.steps.indexOf(current) + 1 : 0;
  return (
    <div className="progress">
      <p className="timeline-caption" aria-hidden="true">
        <span>
          {index} / {props.steps.length}
        </span>
        {current?.label}
      </p>
      <ol className="timeline" aria-label={`Progress. Current step: ${current?.label ?? "none"}.`}>
        {props.steps.map((step) => (
          <li key={step.id} className={`is-${step.state}`} aria-current={step.state === "current" ? "step" : undefined}>
            <span className="timeline-marker" aria-hidden="true" />
            <span className="timeline-label">{step.label}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
