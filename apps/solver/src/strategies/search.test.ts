import { coloring, sat, tour } from "@dito/verifiers";
import { describe, expect, it } from "vitest";
import { factorize, solveColoring, solveQueens, solveSat, solveTour } from "./search";

describe("search strategies", () => {
  it("finds the square's perimeter", () => {
    const order = solveTour([[0, 0], [10, 10], [10, 0], [0, 10]]);
    const params = tour.parseParams({ points: "0 0\n10 10\n10 0\n0 10" });
    if (!params.ok) throw new Error("parse");
    expect(tour.check(params.value, { order })).toEqual({ ok: true, score: 40n });
  });

  it("satisfies a small formula", () => {
    const params = sat.parseParams({ cnf: "p cnf 3 4\n1 2 0\n-1 3 0\n-2 -3 0\n1 -3 0", maxUnsatisfied: 0 });
    if (!params.ok) throw new Error("parse");
    const assignment = solveSat(params.value.numVars, params.value.clauses);
    expect(sat.check(params.value, { assignment }).ok).toBe(true);
  });

  it("colours the Petersen graph with three colours", () => {
    const params = coloring.parseParams({ nodes: 10, edges: "0 1\n1 2\n2 3\n3 4\n4 0\n0 5\n1 6\n2 7\n3 8\n4 9\n5 7\n7 9\n9 6\n6 8\n8 5", maxColors: 3 });
    if (!params.ok) throw new Error("parse");
    expect(sat && coloring.check(params.value, { colors: solveColoring(10, params.value.edges) }).ok).toBe(true);
  });

  it("factors a 60-bit semiprime", () => {
    expect(factorize(1000000016000000063n)?.sort()).toEqual([1000000007n, 1000000009n]);
  });

  it("places eight queens", () => {
    expect(solveQueens(8)).toHaveLength(8);
  });
});
