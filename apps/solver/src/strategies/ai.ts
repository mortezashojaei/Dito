import { forbiddenLean } from "@dito/verifiers";
import { encodeFunctionData, parseAbiItem, type AbiFunction, type Address, type Hex } from "viem";

export type Message = { role: "system" | "user" | "assistant"; content: string };
/** One model call. Returns the model's text, or throws. */
export type Ask = (messages: Message[]) => Promise<string>;

/** The Workers AI binding, as much of it as the solver uses. */
export type AiBinding = { run(model: string, input: unknown): Promise<unknown> };

/** Runs on the Workers Free plan. Bigger models (GLM-5.3, DeepSeek V4.1) need a paid plan; set AI_MODEL to use one. */
export const defaultModel = "@cf/openai/gpt-oss-120b";

/** Newer Workers AI models answer in the chat-completions shape; older ones return `{ response }`. */
export function textOf(output: unknown): string {
  const value = output as { response?: unknown; choices?: Array<{ message?: { content?: unknown } }>; result?: unknown };
  if (value?.result) return textOf(value.result);
  if (typeof value?.response === "string") return value.response;
  const content = value?.choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  throw new Error("The model returned no text.");
}

/**
 * Workers AI, through the Worker's `AI` binding when deployed, or its REST API from a laptop
 * (CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN). Neither needs a model provider's key.
 */
export function workersAi(input: { binding?: AiBinding; accountId?: string; apiToken?: string; model?: string }): Ask | null {
  const model = input.model || defaultModel;
  const body = (messages: Message[]) => ({ messages, max_tokens: 4096, temperature: 0.4 });
  if (input.binding) {
    const binding = input.binding;
    return async (messages) => textOf(await binding.run(model, body(messages)));
  }
  if (input.accountId && input.apiToken) {
    const url = `https://api.cloudflare.com/client/v4/accounts/${input.accountId}/ai/run/${model}`;
    return async (messages) => {
      const response = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${input.apiToken}`, "content-type": "application/json" }, body: JSON.stringify(body(messages)) });
      if (!response.ok) throw new Error(`Workers AI ${response.status}: ${(await response.text()).slice(0, 200)}`);
      return textOf(await response.json());
    };
  }
  return null;
}

/** Drops a reasoning model's thinking and returns the last fenced block, or the whole answer if there is none. */
export function lastBlock(text: string): string {
  const answer = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const blocks = [...answer.matchAll(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/g)];
  return (blocks.length ? blocks[blocks.length - 1][1] : answer).trim();
}

/** What a model wrote, cut down to the proof itself: no theorem header, no comments, no trailing commands. */
export function proofFrom(text: string, statement: string): string {
  let proof = lastBlock(text);
  const header = proof.match(/^(?:theorem|lemma|example)\b[\s\S]*?:=\s*/);
  if (header) proof = proof.slice(header[0].length);
  if (proof.startsWith(statement)) proof = proof.slice(statement.length).replace(/^\s*:=\s*/, "");
  proof = proof
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .map((line) => line.replace(/\s+--.*$/, ""))
    .filter((line) => !/^\s*--/.test(line))
    .join("\n")
    .replace(/\/-[\s\S]*?-\//g, "");
  return proof.replace(/\s+$/, "").replace(/^\s*\n/, "");
}

export type Attempt = { proof: string; error: string | null };

export function proverMessages(statement: string, attempts: Attempt[]): Message[] {
  const rules = [
    "You are a Lean 4 prover. Write a proof for the theorem below.",
    "The checker compiles exactly: `theorem dito_target : <statement> := <your proof>`, using Lean 4 core only. There is no Mathlib, so lemmas such as Finset.sum_range_succ or the `ring`, `linarith` and `nlinarith` tactics do not exist. `omega`, `simp`, `decide`, `induction`, `cases`, `rw`, `exact` and `intro` do, along with core lemmas such as Nat.add_comm, Nat.mul_add and List.range_succ.",
    "When the checker rejects a proof, read the remaining goal in its error and change approach: rewrite with the induction hypothesis (`rw [ih]`) or move it into the goal, normalise with `simp only [...]` or `Nat.mul_add`/`Nat.add_mul`, and finish linear arithmetic with `omega`. Do not resend the same simp call with a longer lemma list. `omega` cannot multiply two variables, so first rewrite products like `n * n` into a shape on both sides that matches.",
    `Your proof must not contain comments, commands starting with #, or any of these words: ${forbiddenLean.join(", ")}.`,
    "Reply with only the proof (a term, or a tactic block starting with `by`) inside one ```lean code block. Do not repeat the statement.",
  ].join("\n");
  const history = attempts.slice(-4).flatMap((attempt): Message[] => [
    { role: "assistant", content: "```lean\n" + attempt.proof + "\n```" },
    { role: "user", content: attempt.error ? `The checker rejected that proof:\n${attempt.error.slice(0, 1500)}\nFix it and send a different proof.` : "That proof was not accepted. Send a different proof." },
  ]);
  return [{ role: "system", content: rules }, { role: "user", content: `Theorem statement:\n${statement}` }, ...history];
}

export type ProposedCall = { function: string; args: unknown[] };

export function auditorMessages(input: { target: Address; invariant: string; functions: string[]; caller: Address; description: string; failures: string[] }): Message[] {
  const rules = [
    "You are a smart contract auditor. A contract has an invariant: a view function that must always return true. Find a sequence of calls that makes it return false.",
    `Every call is sent from the same address, ${input.caller}, to the contract ${input.target}. After your calls the checker calls ${input.invariant}; you win if it returns false. All state is rolled back afterwards.`,
    "Think about what each function does from its name and arguments, how balances or accounting could get out of step (calls to yourself, zero amounts, overflow, repeated calls, ordering), then propose the shortest sequence you believe works.",
    'Reply with one ```json code block holding an array of up to 16 calls, each {"function": "<exact signature from the list>", "args": [<values>]}. Write uint values as decimal strings and addresses as 0x strings.',
  ].join("\n");
  const known = [`Contract: ${input.target}`, `Invariant: ${input.invariant}`, `Callable functions:\n${input.functions.map((item) => `- ${item}`).join("\n")}`];
  if (input.description.trim()) known.push(`What the requester wrote:\n${input.description.trim().slice(0, 4000)}`);
  if (input.failures.length) known.push(`These sequences did not break it:\n${input.failures.slice(-4).join("\n")}`);
  return [{ role: "system", content: rules }, { role: "user", content: known.join("\n\n") }];
}

/** Turns the model's JSON into calldata for the listed functions only. Throws with a reason the model can read. */
export function encodeCalls(text: string, functions: string[]): { calls: Hex[]; summary: string } {
  const value = JSON.parse(lastBlock(text)) as unknown;
  const list = (Array.isArray(value) ? value : (value as { calls?: unknown })?.calls) as ProposedCall[] | undefined;
  if (!Array.isArray(list) || !list.length) throw new Error("Expected a non-empty array of calls.");
  if (list.length > 16) throw new Error("At most 16 calls.");
  const abi = new Map<string, AbiFunction>();
  for (const signature of functions) {
    const item = parseAbiItem(`function ${signature.replace(/^function\s+/, "")}`) as AbiFunction;
    abi.set(signature.replace(/\s+/g, ""), item);
  }
  const calls = list.map((call) => {
    const fn = abi.get(String(call.function ?? "").replace(/\s+/g, ""));
    if (!fn) throw new Error(`${call.function} is not one of the callable functions.`);
    const args = (call.args ?? []).map((arg, index) => (fn.inputs[index]?.type.match(/^u?int/) ? BigInt(String(arg)) : arg));
    return encodeFunctionData({ abi: [fn], functionName: fn.name, args });
  });
  return { calls, summary: list.map((call) => `${call.function}(${(call.args ?? []).join(", ")})`).join(" → ") };
}
