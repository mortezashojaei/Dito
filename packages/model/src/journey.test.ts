import { describe, expect, it } from "vitest";
import { journeySteps } from "./journey";

describe("journeySteps", () => {
  it("starts on the draft and moves only through steps that happened", () => {
    expect(journeySteps({ status: "draft", started: false, submitted: false, accepted: false })[0]?.state).toBe("current");

    const funded = journeySteps({ status: "funded", started: true, submitted: true, accepted: false });
    expect(funded.find((step) => step.state === "current")?.id).toBe("submitted");
    expect(funded.find((step) => step.id === "funded")?.state).toBe("done");
    expect(funded.find((step) => step.id === "paid")?.state).toBe("upcoming");

    const paid = journeySteps({ status: "paid", started: true, submitted: true, accepted: true });
    expect(paid.filter((step) => step.state === "done").map((step) => step.id)).toEqual([
      "draft",
      "published",
      "funded",
      "started",
      "submitted",
      "verified",
    ]);
    expect(paid.find((step) => step.state === "current")?.id).toBe("paid");
  });
});
