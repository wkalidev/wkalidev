// Builds metrics/activity.svg (last 30 days) and metrics/streak.svg
// from the GitHub GraphQL contributionsCollection. No dependencies.
// If the API fails, existing files are left untouched (they keep their
// own "updated" date), and the script exits 0 with a warning.
import { writeFileSync, mkdirSync } from "node:fs";

const LOGIN = process.env.GH_LOGIN || "wkalidev";
const TOKEN = process.env.METRICS_TOKEN || process.env.GITHUB_TOKEN;
const OUT = new URL("../metrics/", import.meta.url);

const C = { bg: "#0d1117", border: "#30363d", lime: "#c6f135", text: "#ffffff", muted: "#8b949e", grid: "#21262d" };
const SANS = "Inter, 'Segoe UI', -apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif";
const MONO = "'JetBrains Mono', 'SFMono-Regular', Consolas, 'Liberation Mono', Menlo, monospace";

async function gql(query, variables) {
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

const CAL = `query($login:String!,$from:DateTime!,$to:DateTime!){
  user(login:$login){ createdAt contributionsCollection(from:$from,to:$to){
    contributionCalendar{ weeks{ contributionDays{ date contributionCount } } } } } }`;

async function allDays() {
  const now = new Date();
  const first = await gql(`query($login:String!){user(login:$login){createdAt}}`, { login: LOGIN });
  let from = new Date(first.user.createdAt);
  const days = new Map();
  while (from < now) {
    const to = new Date(Math.min(now.getTime(), Date.UTC(from.getUTCFullYear() + 1, 0, 1) - 1));
    const d = await gql(CAL, { login: LOGIN, from: from.toISOString(), to: to.toISOString() });
    for (const w of d.user.contributionsCollection.contributionCalendar.weeks)
      for (const day of w.contributionDays) days.set(day.date, day.contributionCount);
    from = new Date(Date.UTC(from.getUTCFullYear() + 1, 0, 1));
  }
  return [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, count]) => ({ date, count }));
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
  // Current streak: today counts if it has contributions; a zero today does not break it yet.
  let i = days.length - 1;
  if (i >= 0 && days[i].count === 0) i--;
  const curEnd = i >= 0 ? days[i].date : null;
  let cur = 0, curStart = null;
  for (; i >= 0 && days[i].count > 0; i--) { cur++; curStart = days[i].date; }
  const total = days.reduce((s, d) => s + d.count, 0);
  return { current: { len: cur, start: curStart, end: cur ? curEnd : null }, longest, total, since: days[0]?.date };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmt = (n) => n.toLocaleString("en-US");
const short = (iso) => new Date(iso + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const today = () => new Date().toISOString().slice(0, 10);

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
  const ticks = [0, 0.5, 1].map((f) => Math.round(max * f));
  const grid = [...new Set(ticks)].map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${C.grid}"/><text x="${L - 10}" y="${y(v) + 4}" class="m" text-anchor="end">${v}</text>`).join("");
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

function streakSvg(s) {
  const W = 480, H = 200;
  const range = (a, b) => (a ? `${short(a)} – ${short(b)}` : "no active streak");
  const col = (cx, value, label, sub) => `<text x="${cx}" y="98" class="n" text-anchor="middle">${value}</text><text x="${cx}" y="126" class="l" text-anchor="middle">${label}</text><text x="${cx}" y="146" class="s" text-anchor="middle">${esc(sub)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Current streak ${s.current.len} days, longest ${s.longest.len} days">
<style>.t{font:600 16px ${SANS};fill:${C.text}}.n{font:700 34px ${MONO};fill:${C.lime}}.l{font:600 13px ${SANS};fill:${C.text}}.s{font:400 10.5px ${MONO};fill:${C.muted}}</style>
<rect x=".5" y=".5" width="${W - 1}" height="${H - 1}" rx="10" fill="${C.bg}" stroke="${C.border}"/>
<text x="20" y="32" class="t">Contribution streak</text>
<line x1="160" x2="160" y1="64" y2="152" stroke="${C.border}"/><line x1="320" x2="320" y1="64" y2="152" stroke="${C.border}"/>
${col(80, fmt(s.total), "Total contributions", `since ${short(s.since)}`)}
${col(240, s.current.len, "Current streak", range(s.current.start, s.current.end))}
${col(400, s.longest.len, "Longest streak", range(s.longest.start, s.longest.end))}
<text x="${W / 2}" y="${H - 16}" class="s" text-anchor="middle">days with ≥1 contribution · updated ${today()}</text>
</svg>\n`;
}

try {
  if (!TOKEN) throw new Error("no METRICS_TOKEN or GITHUB_TOKEN in env");
  const days = await allDays();
  if (days.length < 30) throw new Error(`only ${days.length} days returned`);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(new URL("activity.svg", OUT), activitySvg(days));
  writeFileSync(new URL("streak.svg", OUT), streakSvg(streaks(days)));
  console.log(`ok: ${days.length} days`);
} catch (e) {
  console.warn(`::warning::activity/streak not updated, keeping last good files: ${e.message}`);
}
