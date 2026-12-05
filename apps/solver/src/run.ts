import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { HostedLaunch } from "@dito/model";
import { attachHosted, runSolver } from "./http";
import type { SolverActions } from "./poll";
import { executeSwap } from "./swap";

export type SolverEnv = {
  API_URL: string;
  SOLVER_PRIVATE_KEY?: string;
  HOSTED_PRIVATE_KEY?: string;
  SOLVER_ENS_NAME?: string;
  HOSTED_ENS_NAME?: string;
};

export async function runConfiguredSolvers(env: SolverEnv, hook?: Pick<SolverActions, "hookSource" | "hookReady">): Promise<string[]> {
  if (!env.API_URL) return ["Solver API is not configured."];
  if (!env.SOLVER_PRIVATE_KEY && !env.HOSTED_PRIVATE_KEY) return ["Solver key is not configured."];

  const jobs: Array<Promise<string[]>> = [];
  if (env.SOLVER_PRIVATE_KEY) {
    const account = privateKeyToAccount(env.SOLVER_PRIVATE_KEY as Hex);
    jobs.push(
      runOne(
        env.API_URL,
        env.SOLVER_PRIVATE_KEY,
        {
          name: "Reference solver",
          specialty: "Compression, swaps, and hooks",
          ...(env.SOLVER_ENS_NAME ? { ensName: env.SOLVER_ENS_NAME } : {}),
        },
        undefined,
        { swap: () => executeSwap(account), ...hook },
      ),
    );
  }
  if (env.HOSTED_PRIVATE_KEY) {
    jobs.push(runHosted(env.API_URL, env.HOSTED_PRIVATE_KEY, env.HOSTED_ENS_NAME));
  }
  const notes = (await Promise.all(jobs)).flat();
  return notes;
}

async function runHosted(apiUrl: string, privateKey: string, envEns?: string): Promise<string[]> {
  const launch = await readLaunch(apiUrl);
  if (!launch) return [];
  const notes = await runOne(
    apiUrl,
    privateKey,
    { name: launch.name, specialty: "Compression", ...(envEns ? { ensName: envEns } : {}) },
    { maxSubmissions: launch.maxSubmissions },
  );
  try {
    await attachHosted(privateKeyToAccount(privateKey as Hex), apiUrl, launch.id);
  } catch (error) {
    notes.push(error instanceof Error ? error.message : "Could not mark the hosted agent.");
  }
  return notes;
}

async function runOne(
  apiUrl: string,
  privateKey: string,
  profile: { name: string; specialty: string; ensName?: string },
  limits?: { maxSubmissions?: number },
  actions?: SolverActions,
): Promise<string[]> {
  try {
    return await runSolver(privateKeyToAccount(privateKey as Hex), apiUrl, profile, limits, actions);
  } catch (error) {
    return [error instanceof Error ? error.message : "Solver failed"];
  }
}

async function readLaunch(apiUrl: string): Promise<HostedLaunch | null> {
  try {
    const response = await fetch(`${apiUrl.replace(/\/$/, "")}/api/agents/hosted`);
    if (!response.ok) return null;
    const body = (await response.json()) as { hosted: HostedLaunch | null };
    return body.hosted;
  } catch {
    return null;
  }
}
