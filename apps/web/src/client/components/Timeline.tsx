import { bountyJourney } from "@dito/model";

export function Timeline() {
  return (
    <section className="card stack" aria-labelledby="journey-title">
      <div>
        <h2 id="journey-title">Journey</h2>
        <p className="muted">Not started. The journey begins when this draft is published and funded.</p>
      </div>
      <ol className="timeline" aria-label="Bounty journey, not started">
        {bountyJourney.map((step) => (
          <li key={step.id}>
            <span className="timeline-marker" aria-hidden="true" />
            <span>{step.label}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
