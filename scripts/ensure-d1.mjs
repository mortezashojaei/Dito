import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;

if (!accountId || !token) {
  console.error("Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.");
  process.exit(1);
}

const headers = {
  authorization: `Bearer ${token}`,
  "content-type": "application/json",
};

const databaseId = await findOrCreateDatabase(accountId, headers);
const configPath = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/web/wrangler.jsonc");
const config = await readFile(configPath, "utf8");
const next = config.replace(/"database_id":\s*"[^"]*"/, `"database_id": "${databaseId}"`);
if (next === config) {
  console.error("Could not find database_id in apps/web/wrangler.jsonc.");
  process.exit(1);
}
await writeFile(configPath, next);
console.log(`D1 database dito is ${databaseId}`);

async function findOrCreateDatabase(account, authHeaders) {
  const listed = await cloudflare(`/accounts/${account}/d1/database?per_page=100`, authHeaders);
  const existing = (listed.result ?? []).find((database) => database.name === "dito");
  const existingId = existing?.uuid;
  if (existingId) return expectUuid(existingId);

  const created = await cloudflare(`/accounts/${account}/d1/database`, authHeaders, {
    method: "POST",
    body: JSON.stringify({ name: "dito" }),
  });
  return expectUuid(created.result?.uuid);
}

async function cloudflare(path, authHeaders, init) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, { ...init, headers: authHeaders });
  const body = await response.json();
  if (!body.success) {
    console.error(JSON.stringify(body.errors ?? body, null, 2));
    process.exit(1);
  }
  return body;
}

function expectUuid(value) {
  if (typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value)) return value;
  console.error("Cloudflare did not return a D1 database id.");
  process.exit(1);
}
