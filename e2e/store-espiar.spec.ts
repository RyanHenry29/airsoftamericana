// language: TS, file: e2e/store-espiar.spec.ts, target: Playwright (E2E loja)
// ESPIAR (QuickView) do card de produto: ao abrir, o modal deve ficar estável —
// sem oscilar entre aberto e fechado — e renderizar no viewport inteiro, nunca
// preso à caixa do card. Regressão do bug de containing block: `.pcard-item:hover`
// aplica `transform` (com transition), e `position: fixed` dentro de ancestral
// transformado vira relativo a ele — colapsava na largura do card e alternava
// a cada movimento do mouse. Correção: portal do modal em document.body.
import { test, expect, type Page } from "@playwright/test";

const STORE = process.env.E2E_STORE_URL || "http://localhost:3000";

type Sample = { open: boolean; w: number; h: number; hoverCard: boolean };

async function sample(page: Page): Promise<Sample> {
  return page.evaluate(() => {
    const qv = document.querySelector(".qv");
    const rect = qv?.getBoundingClientRect();
    return {
      open: !!qv,
      w: Math.round(rect?.width ?? 0),
      h: Math.round(rect?.height ?? 0),
      hoverCard: !!document.querySelector(".pcard-item:hover"),
    };
  });
}

async function gotoCatalog(page: Page): Promise<void> {
  await page.goto(`${STORE}/catalogo`);
  try {
    await page.waitForSelector(".pcard-btn--eye", { timeout: 15_000 });
  } catch {
    // Cold start do dev server: a primeira renderização de /catalogo pode
    // sair vazia (fetch da API ainda não aquecido). Um reload compila de vez;
    // se o catálogo estiver genuinamente vazio, o segundo wait falha igual.
    await page.reload();
    await page.waitForSelector(".pcard-btn--eye", { timeout: 30_000 });
  }
  // Hidratação completa antes de interagir (o dev server precisa estar via
  // host permitido — `localhost`, não 127.0.0.1 — senão os handlers não anexam).
  await page.waitForLoadState("networkidle");
}

async function openFirstEspiar(page: Page): Promise<void> {
  const btn = page.locator(".pcard-btn--eye").first();
  await btn.hover();
  await btn.click();
}

test.describe("FASE 3 — ESPIAR/QuickView da loja", () => {
  test.skip(!process.env.E2E_READY, "Requer E2E_READY=1 com API+loja isoladas");

  test("modal abre e permanece estável (sem oscilar) com o mouse em movimento", async ({ page }) => {
    await gotoCatalog(page);
    await openFirstEspiar(page);

    const btnBox = (await page.locator(".pcard-btn--eye").first().boundingBox())!;
    const samples: Sample[] = [];
    for (let i = 0; i < 30; i++) {
      samples.push(await sample(page));
      if (i === 12) {
        // Varre a borda do card, o vizinho e o fundo: antes da correção,
        // cada passagem alternava o transform do card e o modal colapsava
        // e escapava de novo (a oscilação relatada).
        await page.mouse.move(btnBox.x - 60, btnBox.y);
        await page.mouse.move(btnBox.x + btnBox.width + 80, btnBox.y);
        await page.mouse.move(btnBox.x + btnBox.width / 2, btnBox.y);
      }
      await page.waitForTimeout(100);
    }
    console.log("QV_SAMPLES:", JSON.stringify(samples));

    const closed = samples.filter((s) => !s.open).length;
    expect(closed, `modal fechou em ${closed}/30 amostras (oscilação)`).toBe(0);

    const collapsed = samples.filter((s) => s.w <= 600);
    expect(
      collapsed.length,
      `modal colapsado na caixa do card em ${collapsed.length}/30 amostras`,
    ).toBe(0);
    expect(samples[samples.length - 1].h).toBeGreaterThan(400);
  });

  test("clique com o cursor sobre o card abre no viewport inteiro", async ({ page }) => {
    await gotoCatalog(page);
    const btn = page.locator(".pcard-btn--eye").first();
    await btn.hover();
    // Prova que o transform do card está ativo no momento do clique — é
    // exatamente esse ancestral transformado que aprisionava o `fixed`.
    expect(
      await page.evaluate(() => !!document.querySelector(".pcard-item:hover")),
      "cenário inválido: hover do card não está ativo",
    ).toBe(true);

    await btn.click();
    await page.waitForTimeout(300);

    const s = await sample(page);
    console.log("QV_OPEN_STATE:", JSON.stringify(s));
    expect(s.open).toBe(true);
    expect(s.w, "modal preso à caixa do card por transform de ancestral").toBeGreaterThan(600);
  });

  test("fechar por botão e por backdrop; foco abre no fechar e devolve ao gatilho", async ({ page }) => {
    await gotoCatalog(page);
    await openFirstEspiar(page);
    await page.waitForSelector(".qv__close");

    // Foco inicial no botão de fechar (acessibilidade do dialog).
    expect(
      await page.evaluate(() => document.activeElement?.classList.contains("qv__close")),
    ).toBe(true);

    await page.locator(".qv__close").click();
    await expect(page.locator(".qv")).toHaveCount(0);
    // Foco devolvido ao ESPIAR que abriu.
    expect(
      await page.evaluate(() => document.activeElement?.classList.contains("pcard-btn--eye")),
    ).toBe(true);

    await openFirstEspiar(page);
    await page.waitForSelector(".qv");
    const box = (await page.locator(".qv").boundingBox())!;
    // Clique no canto do backdrop (fora do painel central).
    await page.mouse.click(box.x + 8, box.y + 8);
    await expect(page.locator(".qv")).toHaveCount(0);
  });
});
