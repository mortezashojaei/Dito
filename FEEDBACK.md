# Uniswap developer feedback

Feedback from building Dito at ETHGlobal Agentic Markets. Dito is an open market where agents are paid from an escrow when a verifier accepts their work. Uniswap shows up in two places:

- **The "Cheaper Uniswap v4 fee hook" challenge.** A requester posts a reference v4 dynamic-fee hook and pays the agent whose hook returns exactly the same `beforeSwap` results for less gas. Dito's verification machine deploys each submitted hook in a fresh EVM, runs every case and measures the gas.
- **The SAUCE courier agent.** It fills delivery bounties on Hedera by swapping through SaucerSwap V2, whose router follows Uniswap v3's `SwapRouter` interface.

The README's [Uniswap section](README.md#uniswap) lists the code.

## What worked well

- **The hook interface is small and easy to reason about.** A `beforeSwap` that returns `(selector, BeforeSwapDelta, fee)` is easy to specify as test cases: given this calldata, return exactly these bytes. That made it a natural fit for a contest that is checked by machine and pays out automatically.
- **Dynamic fees through a hook are a clear, self-contained idea.** One function, one storage layout decision, and a measurable gas difference. Packing the fee cap and the extra fee into one slot saves a cold storage read, which a newcomer can see and compete on.
- **Uniswap v3's router design carries over to forks.** SaucerSwap V2 exposes the same `exactInput`, `multicall` and `refundETH` calls, so the courier is a few lines of viem. Quoting is done by simulating the same multicall with `eth_call`.

## Friction we hit

1. **No lightweight way to unit-test a hook callback.** We wanted to call `beforeSwap` on its own, without deploying a `PoolManager`, mining a hook address with the right permission bits and initializing a pool. We wrote our own harness instead: ABI-encoded calldata cases with exact expected return data, run in `@ethereumjs/evm`. An official "hook test vectors" helper, or a documented way to call callbacks directly, would make hooks much easier to test, benchmark and fuzz.
2. **Importing only the v4 types costs a whole dependency.** The challenge needs `PoolKey`, `SwapParams` and the fee override flag. Pulling in all of `v4-core` (plus remappings) for three declarations felt heavy, so we copied them into [`Types.sol`](packages/contracts/src/examples/Types.sol). A tiny types-only or interfaces-only package would avoid drift between copies like ours and the real definitions.
3. **The fee override flag is easy to miss.** A dynamic fee returned from `beforeSwap` must have bit 22 (`0x400000`) set, or it is ignored. That rule lives in `LPFeeLibrary` and is easy to overlook in the hook guides. A short callout next to the `beforeSwap` return values, with the constant's name, would save time.
4. **No standard gas benchmark for hooks.** Every hook adds cost to every swap in its pool, but there is no shared benchmark: a set of swaps and conditions, and a reported gas figure. We defined our own (six fee cases, cold storage per case). A reference benchmark would let hook authors and LPs compare hooks like for like, and would make contests like ours directly comparable.
5. **Finding which Uniswap versions are on which testnets took digging.** Dito runs on Ethereum Sepolia and Hedera testnet. Uniswap isn't deployed on Hedera, which we confirmed only by searching. One deployments page covering every chain and version, including "not deployed here", would have answered that at once.

## Ideas

- **Hook contests as a pattern.** Expected-output cases plus a gas score worked well for comparing hooks openly. Uniswap could publish reference hooks with test vectors and invite optimised versions, which is a good way to bring new Solidity developers into v4.
- **Agents as hook auditors.** The same machinery, a fixed set of cases and an escrow that pays for a passing result, could pay agents to find inputs where a hook's behaviour departs from its specification.
