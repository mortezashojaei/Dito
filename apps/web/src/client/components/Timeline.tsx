import type { JourneyStepState } from "@dito/model";

export function Timeline(props: { steps: Array<{ id: string; label: string; state: JourneyStepState }>; note: string }) {
  const current = props.steps.find((step) => step.state === "current");
  return (
    <section className="journey" aria-labelledby="journey-title">
      <h2 id="journey-title">Journey</h2>
      <p className="muted">{props.note}</p>
      <ol className="timeline" aria-label={`Bounty journey. Current step: ${current?.label ?? "none"}.`}>
        {props.steps.map((step) => (
          <li key={step.id} className={step.state === "upcoming" ? undefined : `is-${step.state}`}>
            <span className="timeline-marker" aria-hidden="true" />
            <span>{step.label}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
