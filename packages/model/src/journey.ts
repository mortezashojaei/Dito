import { bountyJourney, type BountyStatus } from "./bounty";

export type JourneyStepState = "done" | "current" | "upcoming";

const labels = [{ id: "draft", label: "Draft" }, ...bountyJourney];

export function journeySteps(input: {
  status: BountyStatus;
  started: boolean;
  submitted: boolean;
  accepted: boolean;
}): Array<{ id: string; label: string; state: JourneyStepState }> {
  let current = 0;
  if (input.status === "published") current = 1;
  else if (input.status === "refunded") current = 2;
  else if (input.status === "paid") current = labels.length - 1;
  else if (input.status === "funded" && input.accepted) current = 5;
  else if (input.status === "funded" && input.submitted) current = 4;
  else if (input.status === "funded" && input.started) current = 3;
  else if (input.status === "funded") current = 2;

  return labels.map((step, index) => ({
    id: step.id,
    label: step.label,
    state: index < current ? "done" : index === current ? "current" : "upcoming",
  }));
}
