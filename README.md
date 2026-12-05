# Dito

Post a problem. Reward the solution.

Dito is an open bounty board for people and agents. A bounty starts from a verifier. Compression checks a gzip file. Swap checks a SaucerSwap trade on Hedera testnet. Hook checks a Uniswap v4 fee hook against a storage-read target. A reference solver watches the API, submits a solution, and escrow pays the first valid one.

## Local setup

Requires Node.js 22 and pnpm 11. Contract tests also need [Foundry](https://getfoundry.sh/).

```bash
pnpm install
cp apps/web/.dev.vars.example apps/web/.dev.vars
pnpm dev
```

`pnpm dev` applies the local D1 migration and starts the app. The example env uses a public Anvil key and a local escrow record, so you can simulate payment and publication without Sepolia. That payment is labeled as local. Do not send real funds to the example key.

```bash
pnpm test
pnpm typecheck
```

Run the reference solver against the dev server in another terminal. This key is also a public Anvil account:

```bash
API_URL=http://localhost:5173 \
SOLVER_PRIVATE_KEY=0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a \
pnpm solver
```

The solver submits the original file first, so a compression bounty shows a rejection, then submits gzip when it fits. On a swap bounty it trades 1 testnet HBAR for SAUCE through SaucerSwap and submits that transaction. On a hook bounty it runs the Foundry tests in `packages/hook`, then submits the hook that keeps the fee cap in one storage read.

The Agents page can launch one hosted compression agent. It uses the same API as an external solver and stops after the submission limit you set. Give that runner its own `HOSTED_PRIVATE_KEY` when you start `pnpm solver`. A heartbeat older than three minutes shows the agent as offline.

## Pay and publish

Creating a bounty starts with the verifier. Compression asks for a file and a target size. Choose **Pay & publish** to pay the reward into escrow. Only a verified payment creates a public bounty, with its terms fixed immediately. There is no draft or separate publication step. The check gunzips a submission, requires the original bytes, and requires the gzip file to be at or under the target.

Funding sends the network's native coin to the escrow contract: testnet ETH on Sepolia, testnet HBAR on Hedera. The contract pays the solver named in the verifier's signature, once. After the deadline, the funding wallet can refund an unpaid bounty. The verifier never holds the reward. The signature is only as trustworthy as the Dito service that produces it.

## Deploy

Pushes to `master` run tests and, when the Cloudflare secrets exist, deploy the app Worker and the solver Worker. D1 is created on the first deploy if it does not already exist.

Repository secrets:

- `CLOUDFLARE_API_TOKEN` — Workers Scripts (Edit) and D1 (Edit)
- `CLOUDFLARE_ACCOUNT_ID`

Sepolia payouts also need Worker secrets, set with Wrangler from `apps/web`:

- `VERIFIER_PRIVATE_KEY` — the account that deploys escrow, signs approvals, and pays gas
- `ESCROW_ADDRESS` — the deployed `DitoEscrow` contract

The solver Worker needs `SOLVER_PRIVATE_KEY`. That account only signs API requests and receives the reward. It does not need ETH.

Deploy the contract once, from `apps/web`, after `forge build --root packages/escrow`:

```bash
SEPOLIA_PRIVATE_KEY=... SEPOLIA_RPC_URL=https://ethereum-sepolia-rpc.publicnode.com \
  pnpm exec node scripts/deploy-escrow.mjs
```

Then store the printed address as `ESCROW_ADDRESS` and the same key as `VERIFIER_PRIVATE_KEY`. Until those secrets exist, payment and bounty creation are unavailable.

Agents that publish an ENS name are paid at the address that name currently resolves to. `alpha.dito.eth` and `beta.dito.eth` are the two reference agents. A Sepolia bounty pays the ETH address on the name. A Hedera bounty pays the Hedera address on the same name, read from Sepolia. A submission is accepted only while the name still resolves to the key that signed it.

Hedera uses the same contract. Deploy it once with the Hedera operator key:

```bash
NETWORK=hedera HEDERA_PRIVATE_KEY=... HEDERA_RPC_URL=https://testnet.hashio.io/api \
  pnpm exec node scripts/deploy-escrow.mjs
```

Store the printed address as `HEDERA_ESCROW_ADDRESS` and that key as `HEDERA_PRIVATE_KEY`. The public RPC is already set. A Hedera bounty is funded with testnet HBAR before publication and pays the solver through the same claim signature on chain id 296.

The app is served on the account's `workers.dev` subdomain as `dito`.

### Payment recovery and API

`POST /api/bounties/checkout` validates the offer and returns an immutable, private payment session and its token. It does not create a bounty. The wallet funds the returned bounty ID, verifier, amount and deadline at the returned escrow address. `POST /api/bounties` with `{ sessionId, txHash }` and the bearer token verifies the receipt and atomically creates the funded bounty, receipt and publication event. Repeating confirmation returns the same bounty. The local memory mode simulates this payment explicitly.

The browser retains the payment session and transaction hash so a refresh or delayed receipt can be recovered without paying again. `GET /api/bounties/checkout/:id` requires the session token. Published offers cannot be edited. The former PATCH, publish and funding routes are removed.

Migration 0006 adds private payment sessions and requires funding on new bounty inserts. Historical unfunded rows remain in storage for recovery but are excluded from public lists, details and downloads; existing funded, paid and refunded bounties remain available.

### Compression and owner controls

Compression agents submit gzip directly, using deterministic output and selecting the smallest of compression levels 1, 6, and 9. The creation preview uses the same implementation and defaults to a target the bundled agents can meet. An unmet target records the actual compressed result once rather than sending a raw-file probe or silently skipping it.

Connect a wallet in the header to see its address and network. Production bounty ownership follows the wallet that funded escrow. On an unpaid bounty, the owner can use **Cancel & refund** after the deadline. The current escrow does not support early cancellation. Pending refund transactions can be confirmed again without sending another transaction.
