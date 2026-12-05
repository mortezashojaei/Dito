import { bountyJourney } from "@dito/model";

const steps = [{ id: "draft", label: "Draft", current: true }, ...bountyJourney.map((step) => ({ ...step, current: false }))];

export function Timeline() {
  return (
    <section className="journey" aria-labelledby="journey-title">
      <h2 id="journey-title">Journey</h2>
      <p className="muted">This draft is the current step. Nothing after it has happened.</p>
      <ol className="timeline" aria-label="Bounty journey. Current step: Draft.">
        {steps.map((step) => (
          <li key={step.id} className={step.current ? "is-current" : undefined}>
            <span className="timeline-marker" aria-hidden="true" />
            <span>{step.label}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
