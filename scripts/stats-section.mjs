// Writes the GitHub stats block between <!-- STATS:START --> / <!-- STATS:END -->
// in README.md, listing only SVGs that exist in metrics/, so the profile never
// shows a broken image or bare alt text while a render is missing.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const ROOT = new URL("../", import.meta.url);
const has = (f) => existsSync(new URL(`metrics/${f}`, ROOT));
const img = (f, alt, width) => `  <img src="./metrics/${f}" alt="${alt}" width="${width}" />`;

const rows = [
  [["streak.svg", "Contribution streak"], ["languages.svg", "Most used languages"]],
  [["activity.svg", "Contribution activity, last 30 days"]],
  [["habits.svg", "Coding habits"], ["achievements.svg", "GitHub achievements"]],
  [["isocalendar.svg", "Contribution calendar, full year"], ["general.svg", "GitHub stats"]],
];

const html = rows
  .map((row) => row.filter(([f]) => has(f)))
  .filter((row) => row.length)
  .map((row) => {
    const width = row.length === 1 && row[0][0] === "activity.svg" ? "98%" : "49%";
    return `<p align="center">\n${row.map(([f, alt]) => img(f, alt, width)).join("\n")}\n</p>`;
  })
  .join("\n");

const README = new URL("README.md", ROOT);
const md = readFileSync(README, "utf8");
const a = "<!-- STATS:START -->", b = "<!-- STATS:END -->";
const i = md.indexOf(a), j = md.indexOf(b);
if (i < 0 || j < i) { console.error("STATS markers not found"); process.exit(1); }
writeFileSync(README, `${md.slice(0, i + a.length)}\n${html}\n${md.slice(j)}`);
console.log(`stats section: ${html.split("<img").length - 1} images`);
