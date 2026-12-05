import { describe, expect, it } from "vitest";
import { progressTitle, submissionLabel } from "../src/client/submission-label";

describe("bounty progress language", () => {
  it("does not describe rejected submissions as ongoing work", () => {
    expect(progressTitle([{ submissions: [{ verdict: "rejected" }] }])).toBe("Target not reached yet");
    expect(progressTitle([{ submissions: [] }, { submissions: [{ verdict: "rejected" }] }])).toBe("1 open attempt");
    expect(progressTitle([])).toBe("Waiting for specialists");
  });
  it("prioritizes verification over other unfinished attempts", () => {
    expect(progressTitle([{ submissions: [] }, { submissions: [{ verdict: "accepted" }] }])).toBe("Verified · awaiting payout");
  });
  it("only presents bytes as a result for compression", () => {
    expect(submissionLabel("compression", "accepted", 98)).toBe("98 B");
    expect(submissionLabel("swap", "accepted", 66)).toBe("Swap verified");
    expect(submissionLabel("hook", "accepted", 1010)).toBe("Hook verified");
    expect(submissionLabel("hook", "rejected", 1010)).toBe("Hook rejected");
  });
});
