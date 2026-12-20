// On-chain stats for the contracts in scripts/contracts.json.
// EVM (Celo, Base): Etherscan V2 multichain API, Blockscout as fallback
// when a chain is not served for the key. Stacks: Hiro API.
// Results go to metrics/onchain.json and into the README between
// <!-- ONCHAIN:<project>:START/END --> markers. When a source fails, the
// last good value for that contract is kept with its own "updated" date.
// Run: node scripts/onchain.ts  (Node >= 23.6 strips the types natively)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";

type Chain = "celo" | "base" | "stacks";
type Contract = { chain: Chain; label: string; address: string };
type Project = { name: string; contracts: Contract[] };
type Stat = { txs: number; wallets: string[]; updated: string; source: string };

const ROOT = new URL("../", import.meta.url);
const STATE = new URL("metrics/onchain.json", ROOT);
const README = new URL("README.md", ROOT);
const KEY = process.env.ETHERSCAN_API_KEY ?? "";
const HIRO_KEY = process.env.HIRO_API_KEY ?? "";

const CHAIN_ID: Record<string, number> = { celo: 42220, base: 8453 };
const BLOCKSCOUT: Record<string, string> = { celo: "https://celo.blockscout.com/api", base: "https://base.blockscout.com/api" };
const EXPLORER: Record<Chain, (a: string) => string> = {
  celo: (a) => `https://celoscan.io/address/${a}`,
  base: (a) => `https://basescan.org/address/${a}`,
  stacks: (a) => `https://explorer.hiro.so/address/${a}?chain=mainnet`,
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);
const fmt = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many: string) => `${fmt(n)} ${n === 1 ? one : many}`;

async function getJson(url: string, headers: Record<string, string> = {}, tries = 6): Promise<any> {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "profile-onchain-stats", ...headers } });
      if (res.status === 429 && i < tries) { await sleep(5000 * i); continue; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (i >= tries) throw e;
      await sleep(1500 * i);
    }
  }
}

// Etherscan-compatible txlist, paged by start block (works on Etherscan V2 and Blockscout).
async function evmTxlist(base: string, extra: string, address: string): Promise<Stat> {
  const seen = new Map<string, string>();
  let start = 0;
  for (let guard = 0; guard < 500; guard++) {
    const url = `${base}${base.includes("?") ? "&" : "?"}module=account&action=txlist&address=${address}&startblock=${start}&endblock=999999999&page=1&offset=1000&sort=asc${extra}`;
    const d = await getJson(url);
    const rows = Array.isArray(d.result) ? d.result : null;
    if (!rows) throw new Error(String(d.result ?? d.message ?? "bad response").slice(0, 160));
    if (d.status !== "1" && rows.length === 0 && !/no transactions found/i.test(d.message ?? "")) throw new Error(String(d.message));
    const before = seen.size;
    for (const t of rows) seen.set(t.hash, String(t.from).toLowerCase());
    if (rows.length < 1000 || seen.size === before) break;
    start = Number(rows[rows.length - 1].blockNumber);
    await sleep(400);
  }
  return { txs: seen.size, wallets: [...new Set(seen.values())].sort(), updated: today(), source: "" };
}

async function evmStat(c: Contract): Promise<Stat> {
  const errors: string[] = [];
  if (KEY) {
    try {
      const s = await evmTxlist(`https://api.etherscan.io/v2/api?chainid=${CHAIN_ID[c.chain]}`, `&apikey=${KEY}`, c.address);
      return { ...s, source: "etherscan-v2" };
    } catch (e) { errors.push(`etherscan: ${(e as Error).message}`); }
  } else errors.push("etherscan: no ETHERSCAN_API_KEY");
  try {
    const s = await evmTxlist(BLOCKSCOUT[c.chain], "", c.address);
    return { ...s, source: "blockscout" };
  } catch (e) { errors.push(`blockscout: ${(e as Error).message}`); }
  throw new Error(errors.join(" | "));
}

async function stacksStat(c: Contract): Promise<Stat> {
  const headers: Record<string, string> = HIRO_KEY ? { "x-api-key": HIRO_KEY } : {};
  const ids = new Map<string, string>();
  let total = Infinity;
  for (let offset = 0; offset < total; offset += 50) {
    const d = await getJson(`https://api.hiro.so/extended/v2/addresses/${c.address}/transactions?limit=50&offset=${offset}`, headers);
    total = Number(d.total);
    if (!Array.isArray(d.results) || Number.isNaN(total)) throw new Error("bad Hiro response");
    for (const r of d.results) ids.set(r.tx.tx_id, r.tx.sender_address);
    if (d.results.length === 0) break;
    await sleep(HIRO_KEY ? 200 : 1200);
  }
  return { txs: Math.max(total, ids.size), wallets: [...new Set(ids.values())].sort(), updated: today(), source: "hiro" };
}

const projects: Record<string, Project> = JSON.parse(readFileSync(new URL("scripts/contracts.json", ROOT), "utf8"));
const state: Record<string, Stat> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const keyOf = (c: Contract) => `${c.chain}:${c.address.toLowerCase()}`;
let failures = 0;

for (const p of Object.values(projects)) {
  for (const c of p.contracts) {
    try {
      const s = c.chain === "stacks" ? await stacksStat(c) : await evmStat(c);
      state[keyOf(c)] = s;
      console.log(`${c.chain} ${c.label}: ${s.txs} txs, ${s.wallets.length} wallets (${s.source})`);
      await sleep(1000);
    } catch (e) {
      failures++;
      const prev = state[keyOf(c)];
      console.warn(`::warning::${p.name} ${c.label} (${c.chain}) failed, ${prev ? `keeping value from ${prev.updated}` : "no previous value"}: ${(e as Error).message}`);
    }
  }
}

mkdirSync(new URL("metrics/", ROOT), { recursive: true });
writeFileSync(STATE, JSON.stringify(state, null, 2) + "\n");

// ---- README rendering ----
let md = readFileSync(README, "utf8");
function put(tag: string, body: string) {
  const a = `<!-- ONCHAIN:${tag}:START -->`, b = `<!-- ONCHAIN:${tag}:END -->`;
  const i = md.indexOf(a), j = md.indexOf(b);
  if (i < 0 || j < i) { console.warn(`::warning::markers for ${tag} not found`); return; }
  md = md.slice(0, i + a.length) + body + md.slice(j);
}

let grandTxs = 0, live = 0;
for (const [id, p] of Object.entries(projects)) {
  const have = p.contracts.filter((c) => state[keyOf(c)]);
  if (!have.length) { put(id, ""); continue; }
  const txs = have.reduce((n, c) => n + state[keyOf(c)].txs, 0);
  const wallets = new Set(have.flatMap((c) => state[keyOf(c)].wallets.map((w) => w.toLowerCase()))).size;
  const updated = have.map((c) => state[keyOf(c)].updated).sort()[0];
  grandTxs += txs;
  live += have.length;
  const main = EXPLORER[have[0].chain](have[0].address);
  const links = have.map((c) => `<a href="${EXPLORER[c.chain](c.address)}">${c.label}${have.some((o) => o !== c && o.label === c.label) ? ` (${c.chain})` : ""}</a>`).join(" · ");
  put(id, `<b>${p.name}</b> · <a href="${main}">${plural(txs, "tx", "txs")}</a> · <a href="${main}">${plural(wallets, "wallet", "wallets")}</a> · updated ${updated}<br/><sub>${links}</sub>`);
}
put("total", `<b><a href="./scripts/contracts.json">${fmt(grandTxs)} on-chain transactions across ${live} live contracts</a></b> · Celo · Base · Stacks`);
writeFileSync(README, md);
console.log(`total: ${grandTxs} txs across ${live} contracts, ${failures} source failure(s)`);
