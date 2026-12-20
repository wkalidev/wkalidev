// Fallback for the Substack feed: Substack answers 403 to GitHub runner IPs,
// so when blog-post-workflow fails this reads the same RSS feed through the
// rss2json relay and writes the SUBSTACK markers in the same format.
// On any error the README is left untouched (last good list stays).
import { readFileSync, writeFileSync } from "node:fs";

const FEED = "https://wkalidev.substack.com/feed";
const README = new URL("../README.md", import.meta.url);
const START = "<!-- SUBSTACK:START -->", END = "<!-- SUBSTACK:END -->";
const esc = (s) => s.replace(/([[\]])/g, "\\$1").replace(/</g, "&lt;").replace(/>/g, "&gt;");

try {
  const res = await fetch(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(FEED)}`);
  if (!res.ok) throw new Error(`relay HTTP ${res.status}`);
  const data = await res.json();
  if (data.status !== "ok" || !Array.isArray(data.items) || !data.items.length) throw new Error(`relay status ${data.status}`);
  const items = data.items
    .sort((a, b) => new Date(b.pubDate) - new Date(a.pubDate))
    .slice(0, 3)
    .filter((i) => /^https:\/\/wkalidev\.substack\.com\//.test(i.link));
  if (!items.length) throw new Error("no valid items");
  const list = items.map((i) => `- [${esc(i.title.trim())}](${i.link}) <sub>${new Date(i.pubDate.replace(" ", "T") + "Z").toISOString().slice(0, 10)}</sub>`).join("\n");
  const md = readFileSync(README, "utf8");
  const a = md.indexOf(START), b = md.indexOf(END);
  if (a < 0 || b < a) throw new Error("markers not found");
  writeFileSync(README, `${md.slice(0, a + START.length)}\n${list}\n${md.slice(b)}`);
  console.log(`ok: ${items.length} posts via relay`);
} catch (e) {
  console.warn(`::warning::Substack fallback failed, keeping last list: ${e.message}`);
}
