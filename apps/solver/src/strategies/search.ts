/** Pure search strategies. Each returns the solution JSON its verifier expects. */

export function solveTour(points: Array<[number, number]>, starts = 6): number[] {
  const n = points.length;
  const dist = (a: number, b: number) => Math.hypot(points[a]![0] - points[b]![0], points[a]![1] - points[b]![1]);
  const length = (order: number[]) => order.reduce((sum, city, index) => sum + dist(city, order[(index + 1) % n]!), 0);
  let best: number[] = [];
  let bestLength = Infinity;
  for (let start = 0; start < Math.min(starts, n); start += 1) {
    const order = [start];
    const left = new Set(Array.from({ length: n }, (_, index) => index).filter((index) => index !== start));
    while (left.size) {
      const last = order[order.length - 1]!;
      let next = -1;
      for (const city of left) if (next < 0 || dist(last, city) < dist(last, next)) next = city;
      order.push(next);
      left.delete(next);
    }
    twoOpt(order, dist);
    const total = length(order);
    if (total < bestLength) {
      best = order;
      bestLength = total;
    }
  }
  return best;
}

function twoOpt(order: number[], dist: (a: number, b: number) => number): void {
  const n = order.length;
  let improved = true;
  let passes = 0;
  while (improved && passes < 200) {
    improved = false;
    passes += 1;
    for (let i = 0; i < n - 1; i += 1) {
      for (let j = i + 2; j < n; j += 1) {
        const a = order[i]!, b = order[i + 1]!, c = order[j]!, d = order[(j + 1) % n]!;
        if (a === d) continue;
        if (dist(a, c) + dist(b, d) < dist(a, b) + dist(c, d) - 1e-9) {
          order.splice(i + 1, j - i, ...order.slice(i + 1, j + 1).reverse());
          improved = true;
        }
      }
    }
  }
}

/** WalkSAT: flips variables in unsatisfied clauses, keeps the best assignment seen. */
export function solveSat(numVars: number, clauses: number[][], maxFlips = 200_000, seed = 1): boolean[] {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  const assignment = Array.from({ length: numVars }, () => random() < 0.5);
  const satisfied = (clause: number[]) => clause.some((literal) => assignment[Math.abs(literal) - 1] === literal > 0);
  let best = [...assignment];
  let bestUnsat = clauses.filter((clause) => !satisfied(clause)).length;
  for (let flip = 0; flip < maxFlips && bestUnsat > 0; flip += 1) {
    const unsat = clauses.filter((clause) => !satisfied(clause));
    if (unsat.length < bestUnsat) {
      bestUnsat = unsat.length;
      best = [...assignment];
      if (bestUnsat === 0) break;
    }
    const clause = unsat[Math.floor(random() * unsat.length)]!;
    let variable: number;
    if (random() < 0.4) {
      variable = Math.abs(clause[Math.floor(random() * clause.length)]!) - 1;
    } else {
      let fewest = Infinity;
      variable = Math.abs(clause[0]!) - 1;
      for (const literal of clause) {
        const index = Math.abs(literal) - 1;
        assignment[index] = !assignment[index];
        const broken = clauses.filter((item) => !satisfied(item)).length;
        assignment[index] = !assignment[index];
        if (broken < fewest) {
          fewest = broken;
          variable = index;
        }
      }
    }
    assignment[variable] = !assignment[variable];
  }
  const finalUnsat = clauses.filter((clause) => !satisfied(clause)).length;
  return finalUnsat < bestUnsat ? assignment : best;
}

/** DSatur greedy colouring. */
export function solveColoring(nodes: number, edges: Array<[number, number]>): number[] {
  const neighbours = Array.from({ length: nodes }, () => new Set<number>());
  for (const [u, v] of edges) {
    neighbours[u]!.add(v);
    neighbours[v]!.add(u);
  }
  const colors = new Array<number>(nodes).fill(-1);
  for (let step = 0; step < nodes; step += 1) {
    let pick = -1;
    let pickSat = -1;
    for (let node = 0; node < nodes; node += 1) {
      if (colors[node] !== -1) continue;
      const saturation = new Set([...neighbours[node]!].map((other) => colors[other]).filter((color) => color !== -1)).size;
      if (saturation > pickSat || (saturation === pickSat && neighbours[node]!.size > neighbours[pick]!.size)) {
        pick = node;
        pickSat = saturation;
      }
    }
    const used = new Set([...neighbours[pick]!].map((other) => colors[other]));
    let color = 0;
    while (used.has(color)) color += 1;
    colors[pick] = color;
  }
  return colors;
}

/** Trial division, then Pollard's rho (Brent). */
export function factorize(n: bigint): [bigint, bigint] | null {
  for (const p of [2n, 3n, 5n, 7n, 11n, 13n]) if (n % p === 0n && n > p) return [p, n / p];
  const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
  for (let c = 1n; c < 50n; c += 1n) {
    let x = 2n, y = 2n, d = 1n;
    const f = (value: bigint) => (value * value + c) % n;
    for (let steps = 0; d === 1n && steps < 2_000_000; steps += 1) {
      x = f(x);
      y = f(f(y));
      d = gcd(x > y ? x - y : y - x, n);
    }
    if (d !== 1n && d !== n) return [d, n / d];
  }
  return null;
}

/** Backtracking N-Queens. Returns each row's column. */
export function solveQueens(n: number): number[] | null {
  const columns: number[] = [];
  const place = (row: number): boolean => {
    if (row === n) return true;
    for (let column = 0; column < n; column += 1) {
      if (columns.every((other, index) => other !== column && Math.abs(other - column) !== row - index)) {
        columns.push(column);
        if (place(row + 1)) return true;
        columns.pop();
      }
    }
    return false;
  };
  return place(0) ? columns : null;
}

/** Proof attempts a Lean specialist tries, one per round, until the verification machine accepts one. */
export const leanTactics = [
  "by decide",
  "by omega",
  "by simp",
  "by intro a b; exact Nat.add_comm a b",
  "by intro a b; omega",
  "by intro n; induction n with\n  | zero => rfl\n  | succ k ih => rw [List.range_succ, List.sum_append]; simp; rw [Nat.mul_add, ih]; simp [Nat.mul_add, Nat.add_mul, Nat.mul_comm]; omega",
  "rfl",
];
