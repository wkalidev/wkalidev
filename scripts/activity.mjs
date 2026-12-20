// Builds metrics/activity.svg (last 30 days) and metrics/streak.svg from the
// GitHub GraphQL contributionsCollection, year by year since account creation.
// With METRICS_TOKEN (owner PAT) it queries `viewer`, so private contributions
// are counted (calendar + restrictedContributionsCount). Without it, it falls
// back to public `user(login)` data and says so on the card.
// On any API failure, existing files are left untouched (they keep their own
// "updated" date) and the script exits 0 with a warning. No dependencies.
import { writeFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";

const LOGIN = process.env.GH_LOGIN || "wkalidev";
const PAT = process.env.METRICS_TOKEN || "";
const TOKEN = PAT || process.env.GITHUB_TOKEN || "";
const OUT = new URL("../metrics/", import.meta.url);

const C = { bg: "#0d1117", border: "#30363d", lime: "#c6f135", text: "#ffffff", muted: "#8b949e", grid: "#21262d" };
const SANS = "Inter, 'Segoe UI', -apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace";

async function gql(query, variables = {}) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "profile-metrics" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors) throw new Error(json.errors.map((e) => e.message).join("; "));
  return json.data;
}

// `viewer` with the owner's PAT; public `user(login:)` otherwise.
const ROOT = PAT ? "viewer" : "user(login:$login)";
const VARS = PAT ? "" : "$login:String!,";
const pick = (d) => (PAT ? d.viewer : d.user);
const FIELDS = `restrictedContributionsCount contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount } } }`;

async function collect() {
  const headArgs = PAT ? "" : "($login:String!)";
  const head = pick(await gql(`query${headArgs}{ ${ROOT}{ login createdAt contributionsCollection{ restrictedContributionsCount contributionCalendar{ totalContributions } } } }`, { login: LOGIN }));
  if (PAT && head.login.toLowerCase() !== LOGIN.toLowerCase()) throw new Error(`METRICS_TOKEN belongs to ${head.login}, expected ${LOGIN}`);
  const lastYear = head.contributionsCollection.contributionCalendar.totalContributions + head.contributionsCollection.restrictedContributionsCount;

  const now = new Date();
  const days = new Map();
  const years = [];
  let from = new Date(head.createdAt);
  while (from < now) {
    const y = from.getUTCFullYear();
    const to = new Date(Math.min(now.getTime(), Date.UTC(y + 1, 0, 1) - 1000));
    const cc = pick(await gql(`query(${VARS}$from:DateTime!,$to:DateTime!){ ${ROOT}{ contributionsCollection(from:$from,to:$to){ ${FIELDS} } } }`, { login: LOGIN, from: from.toISOString(), to: to.toISOString() })).contributionsCollection;
    for (const w of cc.contributionCalendar.weeks) for (const d of w.contributionDays) days.set(d.date, d.contributionCount);
    years.push({ year: y, calendar: cc.contributionCalendar.totalContributions, restricted: cc.restrictedContributionsCount });
    from = new Date(Date.UTC(y + 1, 0, 1));
  }
  const list = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count }));
  return { days: list, years, lastYear, since: head.createdAt.slice(0, 10) };
}

function streaks(days) {
  let longest = { len: 0, start: null, end: null };
  let run = { len: 0, start: null };
  for (const d of days) {
    if (d.count > 0) {
      if (run.len === 0) run.start = d.date;
      run.len++;
      if (run.len > longest.len) longest = { len: run.len, start: run.start, end: d.date };
    } else run = { len: 0, start: null };
  }
  // Current streak: a zero today does not break it yet (the day is not over).
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  const end = i >= 0 ? days[i].date : null;
  let len = 0, start = null;
  for (; i >= 0 && days[i].count > 0; i--) { len++; start = days[i].date; }
  return { current: { len, start, end: len ? end : null }, longest };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (n) => n.toLocaleString("en-US");
const short = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const today = () => new Date().toISOString().slice(0, 10);

// Match the languages card size so both sit in one row at the same height.
function languagesSize() {
  const f = new URL("languages.svg", OUT);
  if (!existsSync(f)) return { W: 480, H: 220 };
  const head = readFileSync(f, "utf8").slice(0, 2000);
  const w = Number(head.match(/<svg[^>]*\swidth="(\d+(?:\.\d+)?)"/)?.[1]);
  const h = Number(head.match(/<svg[^>]*\sheight="(\d+(?:\.\d+)?)"/)?.[1]);
  return w > 0 && h > 0 ? { W: Math.round(w), H: Math.max(180, Math.round(h)) } : { W: 480, H: 220 };
}

function activitySvg(days) {
  const last = days.slice(-30);
  const W = 960, H = 280, L = 48, R = 24, T = 64, B = 44;
  const max = Math.max(1, ...last.map((d) => d.count));
  const x = (i) => L + (i * (W - L - R)) / (last.length - 1);
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const pts = last.map((d, i) => [x(i), y(d.count)]);
  const line = pts.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
  const area = `${line} L${x(last.length - 1).toFixed(1)},${H - B} L${L},${H - B} Z`;
  const sum = last.reduce((s, d) => s + d.count, 0);
  const grid = [...new Set([0, 0.5, 1].map((f) => Math.round(max * f)))].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.grid}"/><text x="${L - 10}" y="${y(v) + 4}" class="m" text-anchor="end">${v}</text>`).join("");
  const labels = last.map((d, i) => (i % 5 === 0 || i === last.length - 1) ? `<text x="${x(i)}" y="${H - B + 22}" class="m" text-anchor="middle">${esc(d.date.slice(5))}</text>` : "").join("");
  const dots = pts.map(([px, py], i) => `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="3" fill="${C.bg}" stroke="${C.lime}" stroke-width="2"><title>${last[i].date}: ${last[i].count}</title></circle>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Contributions over the last 30 days: ${sum}">
<style>.t{font:600 18px ${SANS};fill:${C.text}}.s{font:400 13px ${SANS};fill:${C.muted}}.m{font:400 11px ${MONO};fill:${C.muted}}.k{font:700 18px ${MONO};fill:${C.lime}}</style>
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C.lime}" stop-opacity=".35"/><stop offset="1" stop-color="${C.lime}" stop-opacity="0"/></linearGradient></defs>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="10" fill="${C.bg}" stroke="${C.border}"/>
<text x="24" y="34" class="t">Contribution activity · last 30 days</text>
<text x="${W - 24}" y="34" class="k" text-anchor="end">${fmt(sum)}</text>
<text x="${W - 24}" y="52" class="s" text-anchor="end">contributions · updated ${today()}</text>
${grid}<path d="${area}" fill="url(#g)"/><path d="${line}" fill="none" stroke="${C.lime}" stroke-width="2.5" stroke-linejoin="round"/>${dots}${labels}
</svg>\n`;
}

function streakSvg(s, total, lastYear, since) {
  const { W, H } = languagesSize();
  const mid = H / 2 + 6, cw = W / 3;
  const range = (a, b) => (a ? `${short(a)} – ${short(b)}` : "no active streak");
  const col = (i, value, label, sub) => { const cx = cw * i + cw / 2; return `<text x="${cx}" y="${mid}" class="n" text-anchor="middle">${value}</text><text x="${cx}" y="${mid + 26}" class="l" text-anchor="middle">${label}</text><text x="${cx}" y="${mid + 45}" class="s" text-anchor="middle">${esc(sub)}</text>`; };
  const scope = PAT ? "public + private" : "public only";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Contribution streak: current ${s.current.len} days, longest ${s.longest.len} days, ${total} total contributions">
<style>.t{font:600 16px ${SANS};fill:${C.text}}.n{font:700 30px ${MONO};fill:${C.lime}}.l{font:600 12.5px ${SANS};fill:${C.text}}.s{font:400 10px ${MONO};fill:${C.muted}}</style>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="10" fill="${C.bg}" stroke="${C.border}"/>
<text x="20" y="32" class="t">Contribution streak</text>
<line x1="${cw}" x2="${cw}" y1="${mid - 40}" y2="${mid + 50}" stroke="${C.border}"/><line x1="${cw * 2}" x2="${cw * 2}" y1="${mid - 40}" y2="${mid + 50}" stroke="${C.border}"/>
${col(0, fmt(total), "Total contributions", `since ${short(since)}`)}
${col(1, s.current.len, "Current streak", range(s.current.start, s.current.end))}
${col(2, s.longest.len, "Longest streak", range(s.longest.start, s.longest.end))}
<text x="${W / 2}" y="${H - 14}" class="s" text-anchor="middle">${fmt(lastYear)} in the last year · ${scope} · updated ${today()}</text>
</svg>\n`;
}

try {
  if (!TOKEN) throw new Error("no METRICS_TOKEN or GITHUB_TOKEN in env");
  if (!PAT) console.warn("::warning::METRICS_TOKEN not set: using public contributions only (private ones are not counted)");
  const { days, years, lastYear, since } = await collect();
  if (days.length < 30) throw new Error(`only ${days.length} days returned`);
  let total = 0;
  console.log(`contributions per year (${PAT ? "viewer, public + private" : "user, public only"}):`);
  for (const y of years) {
    const n = y.calendar + y.restricted;
    total += n;
    console.log(`  ${y.year}: ${n}  (calendar ${y.calendar} + restricted ${y.restricted})`);
  }
  console.log(`  all-time: ${total}`);
  console.log(`  last year (rolling, as on github.com/${LOGIN}): ${lastYear}`);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(new URL("activity.svg", OUT), activitySvg(days));
  writeFileSync(new URL("streak.svg", OUT), streakSvg(streaks(days), total, lastYear, since));
} catch (e) {
  console.warn(`::warning::activity/streak not updated, keeping last good files: ${e.message}`);
}
