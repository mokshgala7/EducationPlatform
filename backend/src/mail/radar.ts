import { Resvg } from "@resvg/resvg-js";
import { dirname, join } from "node:path";

type Row = { id: string; name: string; score: string | null };

const fontDir = () => join(dirname(require.resolve("dejavu-fonts-ttf/package.json")), "ttf");
const fmt = (n: number) => n.toFixed(1);

/** The 20-parameter radar chart as SVG, drawn the same way as the admin portal and results page. */
export function radarSvg(rows: Row[]) {
  const size = 760, c = size / 2, r = 250, n = rows.length;
  const at = (i: number, v: number) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return [c + Math.cos(a) * r * (v / 10), c + Math.sin(a) * r * (v / 10)];
  };
  const ring = (v: number) => rows.map((_, i) => at(i, v).map(fmt).join(",")).join(" ");
  const parts: string[] = [`<rect width="${size}" height="${size}" fill="#ffffff"/>`];
  for (const v of [2, 4, 6, 8, 10]) parts.push(`<polygon points="${ring(v)}" fill="none" stroke="#dddddd" stroke-width="1.5"/>`);
  rows.forEach((_, i) => { const [x, y] = at(i, 10); parts.push(`<line x1="${c}" y1="${c}" x2="${fmt(x)}" y2="${fmt(y)}" stroke="#dddddd" stroke-width="1.5"/>`); });
  for (const v of [2, 4, 6, 8, 10]) parts.push(`<text x="${c + 6}" y="${fmt(c - r * v / 10 + 6)}" font-size="17" fill="#888888">${v}</text>`);
  const pts = rows.map((p, i) => at(i, p.score === null ? 0 : Math.max(0, Math.min(10, Number(p.score)))));
  parts.push(`<polygon points="${pts.map(p => p.map(fmt).join(",")).join(" ")}" fill="#1e6b3a" fill-opacity="0.16" stroke="#2e6b3e" stroke-width="3" stroke-linejoin="round"/>`);
  rows.forEach((p, i) => { if (p.score !== null) parts.push(`<circle cx="${fmt(pts[i][0])}" cy="${fmt(pts[i][1])}" r="7" fill="#2e6b3e" stroke="#ffffff" stroke-width="2.5"/>`); });
  rows.forEach((p, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
    const x = c + Math.cos(a) * (r + 40), y = c + Math.sin(a) * (r + 40) + 7;
    parts.push(`<text x="${fmt(x)}" y="${fmt(y)}" font-size="20" fill="#222222" text-anchor="middle">${p.id.replace("P", "")}</text>`);
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" font-family="DejaVu Serif, DejaVu Sans">${parts.join("")}</svg>`;
}

/** PNG of the radar chart for the email (email clients do not display SVG). */
export function radarPng(rows: Row[]): Buffer {
  const resvg = new Resvg(radarSvg(rows), {
    font: { loadSystemFonts: false, fontDirs: [fontDir()], defaultFontFamily: "DejaVu Serif" },
    fitTo: { mode: "width", value: 760 },
  });
  return resvg.render().asPng();
}
