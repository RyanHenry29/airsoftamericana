// Caça-bugs de responsivo/zoom (temporário — apagar após o uso).
import { chromium } from "@playwright/test";
import fs from "node:fs";

const OUT = "test-results/visual";
fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const widths = [320, 360, 768, 960, 1093, 1463, 1920, 2560];
const results = [];

for (const w of widths) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
  const page = await ctx.newPage();
  for (const path of ["/", "/catalogo", "/checkout"]) {
    try {
      await page.goto("http://localhost:3000" + path, { waitUntil: "networkidle", timeout: 60000 });
      const info = await page.evaluate(() => {
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        const rect = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { l: Math.round(r.left), r: Math.round(r.right), t: Math.round(r.top), b: Math.round(r.bottom) };
        };
        const brand = rect(document.querySelector(".brand"));
        const search = rect(document.querySelector(".header-search"));
        const actions = rect(document.querySelector(".header-actions"));
        const overlap = (a, b) => a && b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
        const dept = document.querySelector('.dept-strip, [aria-label="Categorias de produto"]');
        const deptInfo = dept
          ? { sw: dept.scrollWidth, cw: dept.clientWidth, overflowX: getComputedStyle(dept).overflowX }
          : null;
        const steps = document.querySelector('[aria-label="Etapas do checkout"]');
        const stepsInfo = steps ? { sw: steps.scrollWidth, cw: steps.clientWidth } : null;
        return { overflow, overlapBS: overlap(brand, search), overlapSA: overlap(search, actions), deptInfo, stepsInfo };
      });
      const flags = [];
      if (info.overflow > 0) flags.push(`OVERFLOW ${info.overflow}px`);
      if (info.overlapBS) flags.push("brand×search");
      if (info.overlapSA) flags.push("search×actions");
      if (info.deptInfo && info.deptInfo.sw > info.deptInfo.cw + 2) flags.push(`dept clip ${info.deptInfo.sw}>${info.deptInfo.cw} (${info.deptInfo.overflowX})`);
      if (info.stepsInfo && info.stepsInfo.sw > info.stepsInfo.cw + 2) flags.push(`steps clip ${info.stepsInfo.sw}>${info.stepsInfo.cw}`);
      results.push(`${w}px ${path} ${flags.length ? "BUG: " + flags.join("; ") : "ok"}`);
      if (path === "/" && [960, 1093, 2560].includes(w)) {
        const shot = `${OUT}/zoom-${w}-header.png`;
        await page.screenshot({ path: shot, clip: { x: 0, y: 0, width: w, height: 220 } });
        results.push(`  shot ${shot}`);
      }
    } catch (e) {
      results.push(`${w}px ${path} ERRO ${String(e).slice(0, 140)}`);
    }
  }
  await ctx.close();
}
await browser.close();
console.log(results.join("\n"));
