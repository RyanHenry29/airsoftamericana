// language: TS, file: e2e/qa-flows.spec.ts, target: Playwright (QA manual automatizado)
// Fluxos reais de ponta a ponta em ambiente isolado: admin (login MFA,
// categoria, marca, produto+fotos, edição, cupom, banner, pedidos) e loja
// (compra com cupom, rastreio, cancelamento). Screenshots em qa-shots/.
import { test, expect, type Page } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";
import { createHmac } from "node:crypto";
import { API, ADMIN, totpFromSecretBase32 } from "./helpers";

const STORE = process.env.E2E_STORE_URL || "http://localhost:3300";

const PASS = "Senha123!";
const RUN = Date.now();
const catName = `QA Cat ${RUN}`;
const brandName = `QA Brand ${RUN}`;
const prodName = `QA Produto ${RUN}`;
const SKU = `QA-${RUN}`;
const couponCode = `QA${String(RUN).slice(-6)}`;
const customerEmail = `qa-${RUN}@e2e.local`;
let productSlug = "";
let orderNumber = "";
let order2Number = "";
let checkoutTxId = "";

const SHOTS = "qa-shots";
async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false }).catch(() => undefined);
}

async function addDemoToCart(page: Page) {
  // Hidratação tardia/chuncks em compile no dev podem engolir cliques:
  // tenta, recarrega para chunks novos e tenta de novo até persistir.
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) {
      await page.reload().catch(() => undefined);
      await page.waitForLoadState("networkidle").catch(() => undefined);
    }
    await page.getByRole("button", { name: /adicionar ao carrinho|comprar/i }).first().click();
    try {
      await expect.poll(async () => {
        const j = await (await page.request.get(`${API}/api/cart`)).json().catch(() => ({}));
        return (j.items ?? []).length;
      }, { timeout: 6_000 }).toBeGreaterThan(0);
      return;
    } catch { /* próximo clique (com reload) */ }
  }
  throw new Error("add-to-cart nao persistiu apos 4 tentativas");
}

async function captureOrderNumber(page: Page): Promise<string> {
  for (let i = 0; i < 30; i++) {
    const t = await page.locator("body").innerText();
    const m = t.match(/[A-Z]{2}-\d{6}-\d+/);
    if (m) return m[0];
    await page.waitForTimeout(1000);
  }
  return "";
}

async function adminLogin(page: Page, email = "admin-mfa@e2e.local", secretEnv = "E2E_TOTP_SECRET") {
  // Duas rodadas completas toleram compile frio do dev (rota /mfa/verify pode
  // demorar >30s sob carga) sem queimar tentativas de TOTP no servidor.
  for (let round = 0; round < 2; round++) {
    await page.goto(`${ADMIN}/login`);
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Senha").fill(PASS);
    await page.getByRole("button", { name: /entrar/i }).first().click();
    await expect(page).toHaveURL(/\/mfa\/verify/, { timeout: 60_000 });
    // TOTP: gerar/submeter com folga dentro da janela de 30s (senão o código
    // expira no meio e tentativas repetidas disparam o bloqueio do servidor).
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      const intoWindow = new Date().getSeconds() % 30;
      // Tentativa seguinte (ou janela já no fim): espera virar — reusar o
      // mesmo código de 30s é rejeitado pelo servidor (replay), inclusive
      // quando outro teste logou com o mesmo usuário na mesma janela.
      if (attempt > 0 || intoWindow > 20) await page.waitForTimeout((30 - intoWindow + 1) * 1000);
      const code = totpFromSecretBase32(process.env[secretEnv]!);
      try {
        await page.getByLabel(/código/i).fill(code, { timeout: 45_000 });
      } catch {
        // O verify auto-envia ao completar o código: se o fill navegou para o
        // painel, o input já não existe — cair no fallback esperaria para sempre.
        if (!page.url().includes("/mfa/verify") && !page.url().includes("/login")) { ok = true; break; }
        await page.locator('input[autocomplete="one-time-code"], input[inputmode="numeric"]').first().fill(code, { timeout: 60_000 });
      }
      if (page.url().includes("/mfa/verify")) {
        await page.getByRole("button", { name: /verificar|entrar|confirmar/i }).first().click().catch(() => undefined);
      }
      await page.waitForTimeout(2500);
      ok = !page.url().includes("/mfa/verify");
      if (!ok) await page.waitForTimeout(5000);
    }
    if (ok) break;
    if (round === 1) await expect(page).not.toHaveURL(/\/(login|mfa)/);
  }
}

test.beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  // PNG válido 48x48 (zlib + CRC32 na mão — sem depender de sharp na raiz).
  const { deflateSync } = await import("node:zlib");
  const crcTable = Array.from({ length: 256 }, (_v, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const typeBuf = Buffer.from(type, "ascii");
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])));
    return Buffer.concat([len, typeBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(48, 0); ihdr.writeUInt32BE(48, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
  const raw = Buffer.alloc(49 * 48);
  for (let y = 0; y < 48; y++) { raw[y * 49] = 0; for (let x = 0; x < 48; x++) { const o = y * 49 + 1 + x * 3; raw[o] = 0x7a; raw[o + 1] = 0x9a; raw[o + 2] = 0x5a; } }
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  writeFileSync(`${SHOTS}/fixture.png`, png);
});

test.describe.serial("QA fluxos reais", () => {
  // Dev servers compilam rotas no primeiro hit — 60s do config estoura no
  // login MFA (compile + janela TOTP). Orçamento folgado neste spec de QA.
  test.setTimeout(240_000);
  test("admin: login MFA + dashboard", async ({ page }) => {
    await adminLogin(page);
    await shot(page, "01-dashboard");
    await expect(page.getByText(/pedidos|dashboard|vendas/i).first()).toBeVisible();
  });

  test("admin: criar categoria e marca", async ({ page }) => {
    await adminLogin(page, "admin-mfa-csv1@e2e.local", "E2E_TOTP_SECRET_CSV1");
    await page.goto(`${ADMIN}/categories`);
    await page.getByLabel("Nome", { exact: true }).fill(catName);
    await page.getByRole("button", { name: /salvar|criar|adicionar/i }).first().click();
    await expect.poll(async () => {
      const r = await page.request.get(`${API}/api/admin/categories`);
      if (!r.ok()) return false;
      const j = await r.json();
      const arr = [j, j.categories, j.items].find(Array.isArray) ?? [];
      return arr.some((c: any) => c.name === catName);
    }, { timeout: 15000 }).toBe(true);
    await shot(page, "02-categoria");

    await page.goto(`${ADMIN}/brands`);
    await page.getByLabel("Nome", { exact: true }).fill(brandName);
    await page.getByRole("button", { name: /criar marca/i }).click();
    await expect.poll(async () => {
      const r = await page.request.get(`${API}/api/admin/brands`);
      if (!r.ok()) return false;
      const j = await r.json();
      const arr = [j, j.brands, j.items].find(Array.isArray) ?? [];
      return arr.some((b: any) => b.name === brandName);
    }, { timeout: 15000 }).toBe(true);
    await shot(page, "03-marca");
  });

  test("admin: criar produto com foto e publicar", async ({ page }) => {
    await adminLogin(page, "admin-mfa-catalog@e2e.local", "E2E_TOTP_SECRET_CATALOG");
    await page.goto(`${ADMIN}/products/new`);
    await page.getByLabel("Nome", { exact: true }).fill(prodName);
    await page.getByLabel("Categoria").selectOption({ label: catName });
    await page.locator("#brandId").selectOption({ label: brandName }).catch(async () => {
      await page.getByLabel("Marca").selectOption({ label: brandName });
    });
    await page.getByLabel(/SKU/).fill(SKU);
    await page.getByLabel(/Descrição/).fill("Produto de teste QA automatizado.");
    await page.getByLabel(/Preço de venda/).fill("199.90");
    const peso = page.getByLabel(/peso/i);
    if ((await peso.count()) > 0) await peso.first().fill("500");
    await page.getByLabel(/Estoque inicial/).fill("5");
    await page.locator('.image-picker input[type="file"]').setInputFiles(`${SHOTS}/fixture.png`);
    await expect(page.locator(".image-picker__preview img")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Processando e enviando/)).toBeHidden({ timeout: 30_000 });
    await shot(page, "04-produto-form");
    await page.getByRole("button", { name: /cadastrar produto/i }).click();
    await expect(page).toHaveURL(/\/products\/?$/, { timeout: 20000 });
    productSlug = prodName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    await shot(page, "05-produto-criado");
    // API pública: produto visível (CAT-02: foto+preço+peso+estoque) com imagem
    const res = await page.request.get(`${API}/api/store/products/${productSlug}`);
    expect(res.ok()).toBe(true);
    const body = await res.json();
    expect((body.images ?? body.product?.images ?? []).length).toBeGreaterThan(0);
  });

  test("admin: editar preço do produto", async ({ page }) => {
    await adminLogin(page, "admin-mfa-csv2@e2e.local", "E2E_TOTP_SECRET_CSV2");
    const list = await (await page.request.get(`${API}/api/store/products/${productSlug}`)).json();
    const id = list.product?.id ?? list.id;
    await page.goto(`${ADMIN}/products/${id}`);
    await page.locator(`input[aria-label="Preço ${SKU}"]`).fill("179.90");
    await page.getByRole("button", { name: /salvar preços/i }).click();
    await expect.poll(async () => {
      const j = await (await page.request.get(`${API}/api/store/products/${productSlug}`)).json();
      return j.product?.priceCents ?? j.priceCents ?? j.variants?.[0]?.priceCents;
    }, { timeout: 20_000 }).toBe(17990);
    await shot(page, "06-produto-editado");
  });

  test("admin: criar cupom", async ({ page }) => {
    await adminLogin(page, "admin-mfa-csv3@e2e.local", "E2E_TOTP_SECRET_CSV3");
    await page.goto(`${ADMIN}/cupons`);
    await page.getByLabel(/Código/).fill(couponCode);
    await page.getByLabel(/Tipo/).selectOption("percentual").catch(async () => {
      await page.locator("#cp-kind").selectOption("percentual");
    });
    await page.getByLabel(/Percentual/).fill("10");
    await page.getByRole("button", { name: /criar cupom/i }).click();
    await expect(page.getByText(couponCode).first()).toBeVisible();
    await shot(page, "07-cupom");
  });

  test("admin: criar banner com foto", async ({ page }) => {
    await adminLogin(page, "admin-mfa-csv4@e2e.local", "E2E_TOTP_SECRET_CSV4");
    await page.goto(`${ADMIN}/banners`);
    await page.getByLabel(/Nome do banner/).fill(`QA Banner ${RUN}`);
    await page.locator('input[type="file"]').first().setInputFiles(`${SHOTS}/fixture.png`);
    const alt = page.getByLabel(/texto alternativo/i);
    if ((await alt.count()) > 0) await alt.first().fill("Banner de teste QA");
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: /criar banner/i }).click();
    await expect(page.getByText(`QA Banner ${RUN}`).first()).toBeVisible({ timeout: 15000 });
    await shot(page, "08-banner");
  });

  test("loja: compra com cupom (convidado, PIX sandbox)", async ({ page }) => {
    page.on("console", (m) => { if (m.type() === "error") console.log("[console]", m.text().slice(0, 160)); });
    // Captura o providerTransactionId da resposta do checkout (payload PIX
    // do sandbox) — o webhook de confirmação casa pagamento só por ele.
    page.on("response", async (res) => {
      if (res.url().includes("/api/checkout") && res.request().method() === "POST") {
        const txt = await res.text().catch(() => "");
        const m = txt.match(/sbx_[0-9a-f-]{36}/);
        if (m) checkoutTxId = m[0];
      }
    });
    await page.goto(`${STORE}/catalogo`);
    await page.locator(`a[href*="demo-e2e-produto"]`).first().click();
    await expect(page).toHaveURL(/demo-e2e-produto/);
    const cookiePdp = page.getByRole("button", { name: /recusar/i });
    if ((await cookiePdp.count()) > 0) await cookiePdp.first().click().catch(() => undefined);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await addDemoToCart(page);
    await page.goto(`${STORE}/checkout`);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    const cookieBtn = page.getByRole("button", { name: /recusar/i });
    if ((await cookieBtn.count()) > 0) await cookieBtn.first().click().catch(() => undefined);
    const cartAfterCookie = await (await page.request.get(`${API}/api/cart`)).json().catch(() => ({}));
    console.log("CART_AFTER_COOKIE:", JSON.stringify(cartAfterCookie).slice(0, 300));
    // Seletor NÃO pode ser getByLabel(/Seu e-mail/): o rodapé tem aria-label igual
    // (newsletter) e existe no HTML antes do campo de convidado montar via /auth/me.
    await expect(page.locator("#guest-email")).toBeVisible({ timeout: 20000 });
    await page.locator("#guest-email").fill(customerEmail);
    await expect.poll(async () => page.locator("#guest-email").inputValue().catch(() => "")).toBe(customerEmail);
    const emailVal = async (tag: string) => console.log(tag, JSON.stringify(await page.locator("#guest-email").inputValue().catch(() => "ERR")));
    await emailVal("EMAIL_AFTER_FILL");
    // Nascimento só aparece com item 18+ no carrinho (demo não é) — condicional.
    const dob = page.getByLabel(/Data de nascimento/);
    if ((await dob.count()) > 0) await dob.fill("1990-01-01");
    await page.getByLabel(/Quem vai receber/).fill("Cliente QA");
    await page.getByLabel(/CEP/).fill("13010-000");
    await emailVal("EMAIL_AFTER_CEP_FILL");
    await page.waitForTimeout(2500);
    await emailVal("EMAIL_AFTER_CEP_WAIT");
    await page.getByLabel(/Número/).fill("123");
    // Autofill por CEP pode não vir (rede): completa o mínimo se vier vazio.
    const rua = page.getByLabel(/Rua/);
    if ((await rua.count()) > 0 && !(await rua.inputValue().catch(() => ""))) await rua.fill("Rua QA");
    const cidade = page.getByLabel(/Cidade/);
    if ((await cidade.count()) > 0 && !(await cidade.inputValue().catch(() => ""))) await cidade.fill("Campinas");
    const uf = page.getByLabel(/UF/);
    if ((await uf.count()) > 0 && !(await uf.inputValue().catch(() => ""))) await uf.fill("SP");
    const bairro = page.getByLabel(/Bairro/);
    if ((await bairro.count()) > 0 && !(await bairro.inputValue().catch(() => ""))) await bairro.fill("Centro");
    await page.locator("#coupon").fill(couponCode);
    await emailVal("EMAIL_AFTER_COUPON");
    const cartAfterCep = await (await page.request.get(`${API}/api/cart`)).json().catch(() => ({}));
    console.log("CART_AFTER_CEP_COUPON:", JSON.stringify(cartAfterCep).slice(0, 300));
    await page.getByLabel(/Li e aceito os termos/).check();
    await shot(page, "09-checkout");
    await page.getByRole("button", { name: /finalizar|pagar|confirmar pedido/i }).first().click();
    await expect(page.getByText(/pedido|sucesso|confirmado/i).first()).toBeVisible({ timeout: 20000 });
    orderNumber = await captureOrderNumber(page);
    await shot(page, "10-confirmacao");
    expect(orderNumber).toBeTruthy();
  });

  test("admin: expedir pedido (separação → envio com rastreio)", async ({ page }) => {
    await adminLogin(page, "admin-mfa-catalog@e2e.local", "E2E_TOTP_SECRET_CATALOG");
    await page.goto(`${ADMIN}/orders`);
    const answers = ["Correios", "QA-TRACK-123"];
    page.on("dialog", async (d) => { await d.accept(answers.shift() ?? ""); });
    const row = page.locator("tr", { hasText: orderNumber.replace(/^#/, "") }).first();
    await expect(row).toBeVisible({ timeout: 15000 });
    await shot(page, "11-orders-admin");
    // PIX sandbox nasce pendente: confirma pagando via webhook assinado
    // (mesmo caminho de um gateway real) antes das transições do painel.
    {
      const lj = await (await page.request.get(`${API}/api/admin/orders`)).json();
      const arr = [lj.orders, lj.items, lj].find(Array.isArray) ?? [];
      const ord = arr.find((o: any) => String(o.number).includes(orderNumber.replace(/^#/, "")));
      expect(ord, "pedido na lista admin").toBeTruthy();
      const detail = await (await page.request.get(`${API}/api/admin/orders/${ord.id}`)).json();
      const deepTx = (o: any): any => {
        if (!o || typeof o !== "object") return null;
        if (typeof o.providerTransactionId === "string" && o.providerTransactionId) return o;
        for (const v of Object.values(o)) { const r = deepTx(v); if (r) return r; }
        return null;
      };
      const pay = deepTx(detail) ?? detail.payment ?? {};
      console.log("PAYMENT_OBJ:", JSON.stringify(detail.payment).slice(0, 350));
      const txId = checkoutTxId || pay.providerTransactionId || pay.transactionId || pay.providerId;
      const payAmount = pay.amountCents ?? pay.amount;
      expect(txId, "pagamento sandbox do pedido").toBeTruthy();
      const rawBody = JSON.stringify({
        id: `qa-wh-${RUN}`,
        type: "payment.approved",
        data: { transactionId: txId, amountCents: payAmount, currency: "BRL", externalReference: ord.id, accountId: "loja-e2e" },
      });
      const sig = "sha256=" + createHmac("sha256", "sandbox-secret").update(rawBody).digest("hex");
      const wh = await page.request.post(`${API}/api/webhooks/sandbox`, { data: rawBody, headers: { "content-type": "application/json", "x-signature": sig } });
      expect(wh.ok(), `webhook sandbox HTTP ${wh.status()}`).toBe(true);
      await page.reload();
      await expect(row).toBeVisible({ timeout: 15000 });
    }
    const approve = row.getByRole("button", { name: /aprovar pagamento/i });
    if (await approve.isVisible().catch(() => false)) await approve.click();
    await page.waitForTimeout(1200);
    const sep = row.getByRole("button", { name: /iniciar separação/i });
    if (await sep.isVisible().catch(() => false)) await sep.click();
    await page.waitForTimeout(1200);
    const prep = row.getByRole("button", { name: /preparar envio/i });
    if (await prep.isVisible().catch(() => false)) await prep.click();
    await page.waitForTimeout(1200);
    await row.getByRole("button", { name: /marcar como enviado/i }).click();
    await page.waitForTimeout(2000);
    await shot(page, "12-order-shipped");
    const track = await page.request.get(`${API}/api/store/orders/track?number=${encodeURIComponent(orderNumber)}&email=${encodeURIComponent(customerEmail)}`);
    expect(track.ok()).toBe(true);
    const tj = await track.json();
    expect(JSON.stringify(tj)).toContain("QA-TRACK-123");
  });

  test("loja: rastreamento público mostra o código", async ({ page }) => {
    await page.goto(`${STORE}/rastreamento`);
    await page.getByPlaceholder(/AA-2026/).fill(orderNumber.replace(/^#/, ""));
    await page.getByPlaceholder(/seu@email/).fill(customerEmail);
    await page.getByRole("button", { name: /consultar/i }).click();
    await expect(page.getByText(/QA-TRACK-123/).first()).toBeVisible({ timeout: 15000 });
    await shot(page, "13-rastreio");
  });

  test("cliente: pedido boleto aguardando → cancelar pela conta (API)", async ({ page }) => {
    // registra via API e usa a sessão (cookie) nos fluxos seguintes
    const reg = await page.request.post(`${API}/api/auth/register`, {
      data: { name: "Cliente QA", email: `qa2-${RUN}@e2e.local`, password: "Senha123!", cpf: "52998224725", birthDate: "1990-01-01" },
    });
    const regText = await reg.text().catch(() => "");
    expect(reg.ok(), regText.slice(0, 300)).toBe(true);
    await page.goto(`${STORE}/catalogo`);
    await page.locator(`a[href*="demo-e2e-produto"]`).first().click();
    const cookiePdp2 = page.getByRole("button", { name: /recusar/i });
    if ((await cookiePdp2.count()) > 0) await cookiePdp2.first().click().catch(() => undefined);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await addDemoToCart(page);
    await page.goto(`${STORE}/checkout`);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    const cookieBtn2 = page.getByRole("button", { name: /recusar/i });
    if ((await cookieBtn2.count()) > 0) await cookieBtn2.first().click().catch(() => undefined);
    // logado: e-mail/dados pré-preenchidos pela conta; só endereço e boleto
    const recip = page.getByLabel(/Quem vai receber/);
    if ((await recip.count()) > 0 && !(await recip.inputValue().catch(() => ""))) await recip.fill("Cliente QA");
    await page.getByLabel(/CEP/).fill("13010-000");
    await page.waitForTimeout(1500);
    await page.getByLabel(/Número/).fill("456");
    const dob2 = page.getByLabel(/Data de nascimento/);
    if ((await dob2.count()) > 0) await dob2.fill("1990-01-01");
    const rua2 = page.getByLabel(/Rua/);
    if ((await rua2.count()) > 0 && !(await rua2.inputValue().catch(() => ""))) await rua2.fill("Rua QA");
    const cidade2 = page.getByLabel(/Cidade/);
    if ((await cidade2.count()) > 0 && !(await cidade2.inputValue().catch(() => ""))) await cidade2.fill("Campinas");
    const uf2 = page.getByLabel(/UF/);
    if ((await uf2.count()) > 0 && !(await uf2.inputValue().catch(() => ""))) await uf2.fill("SP");
    const bairro2 = page.getByLabel(/Bairro/);
    if ((await bairro2.count()) > 0 && !(await bairro2.inputValue().catch(() => ""))) await bairro2.fill("Centro");
    await page.getByLabel(/Li e aceito os termos/).check().catch(() => undefined);
    const boleto = page.getByLabel(/boleto/i).first();
    if ((await boleto.count()) > 0) await boleto.click().catch(() => undefined);
    const emailField = page.locator("#guest-email");
    if ((await emailField.count()) > 0 && !(await emailField.inputValue().catch(() => ""))) {
      await emailField.fill(`qa2-${RUN}@e2e.local`);
    }
    await page.getByRole("button", { name: /finalizar|pagar|confirmar pedido/i }).first().click();
    await page.waitForTimeout(2000);
    order2Number = await captureOrderNumber(page);
    await shot(page, "14-checkout-boleto");
    expect(order2Number).toBeTruthy();

    const ordersRes = await page.request.get(`${API}/api/orders`);
    const oj = await ordersRes.json();
    const list = oj.items ?? oj.orders ?? oj;
    const mine = (Array.isArray(list) ? list : []).find((o: any) => String(o.number).includes(order2Number.replace(/^#/, "")));
    expect(mine, "pedido 2 na lista do cliente").toBeTruthy();
    if (mine?.status !== "aguardando_pagamento") {
      test.info().annotations.push({ type: "nota", description: `pedido2 status=${mine?.status} (esperado aguardando_pagamento p/ cancelar)` });
    }
    const cancel = await page.request.post(`${API}/api/customer/orders/${mine.id}/cancel`, { data: {} });
    expect(cancel.ok()).toBe(true);
    const after = await (await page.request.get(`${API}/api/orders/${encodeURIComponent(order2Number.replace(/^#/, ""))}`)).json();
    expect(JSON.stringify(after)).toContain("cancelado");
    await shot(page, "15-cancelado");
  });

  test("admin: settings carregam (visual)", async ({ page }) => {
    await adminLogin(page, "admin-mfa-catalog@e2e.local", "E2E_TOTP_SECRET_CATALOG");
    await page.goto(`${ADMIN}/settings`);
    await page.waitForTimeout(1500);
    await shot(page, "16-settings");
    await expect(page.locator("body")).toContainText(/configura|loja|comercial/i);
  });

  test("loja+admin: avaliação real (entregue → envia → modera → aparece → duplicada bloqueia)", async ({ page }) => {
    test.setTimeout(300_000);
    const revEmail = `rev12-${RUN}@e2e.local`;
    page.on("response", async (res) => {
      if (res.url().includes("/api/checkout") && res.request().method() === "POST") {
        const txt = await res.text().catch(() => "");
        const m = txt.match(/sbx_[0-9a-f-]{36}/);
        if (m) checkoutTxId = m[0];
      }
    });
    const reg = await page.request.post(`${API}/api/auth/register`, {
      data: { name: "Cliente Avaliador", email: revEmail, password: PASS, cpf: "52998224725", birthDate: "1990-01-01" },
    });
    expect(reg.ok(), (await reg.text()).slice(0, 200)).toBe(true);
    await page.goto(`${STORE}/catalogo`);
    await page.locator(`a[href*="demo-e2e-produto"]`).first().click();
    await expect(page).toHaveURL(/demo-e2e-produto/);
    await addDemoToCart(page);
    await page.goto(`${STORE}/checkout`);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.getByLabel(/CEP/).fill("13010-000");
    await page.waitForTimeout(2200);
    await page.getByLabel(/Número/).fill("321");
    for (const [re, val] of [[/Rua/, "Rua QA"], [/Cidade/, "Campinas"], [/UF/, "SP"], [/Bairro/, "Centro"]] as const) {
      const f = page.getByLabel(re);
      if ((await f.count()) > 0 && !(await f.inputValue().catch(() => ""))) await f.fill(val);
    }
    await page.getByLabel(/Li e aceito os termos/).check();
    await page.getByRole("button", { name: /finalizar|pagar|confirmar pedido/i }).first().click();
    await expect(page.getByText(/pedido|sucesso|confirmado/i).first()).toBeVisible({ timeout: 20000 });
    const revOrderNumber = await captureOrderNumber(page);
    expect(revOrderNumber).toBeTruthy();
    await shot(page, "17-rev-confirmacao");

    // Confirma o PIX via webhook sandbox assinado e expede até entregue.
    // Usuário csv4 (dedicado): o catalog é reutilizado nos testes 3/8/11 e
    // o replay de TOTP na mesma janela de 30s derrubava este login.
    await adminLogin(page, "admin-mfa-csv4@e2e.local", "E2E_TOTP_SECRET_CSV4");
    const lj = await (await page.request.get(`${API}/api/admin/orders`)).json();
    const arr = [lj.orders, lj.items, lj].find(Array.isArray) ?? [];
    const ord = arr.find((o: any) => String(o.number).includes(revOrderNumber.replace(/^#/, "")));
    expect(ord, "pedido do avaliador na lista admin").toBeTruthy();
    const detail = await (await page.request.get(`${API}/api/admin/orders/${ord.id}`)).json();
    const deepTx = (o: any): any => {
      if (!o || typeof o !== "object") return null;
      if (typeof o.providerTransactionId === "string" && o.providerTransactionId) return o;
      for (const v of Object.values(o)) { const r = deepTx(v); if (r) return r; }
      return null;
    };
    const pay = deepTx(detail) ?? detail.payment ?? {};
    const txId = checkoutTxId || pay.providerTransactionId || pay.transactionId || pay.providerId;
    expect(txId, "pagamento sandbox do pedido avaliador").toBeTruthy();
    const rawBody = JSON.stringify({
      id: `qa-wh-rev-${RUN}`,
      type: "payment.approved",
      data: { transactionId: txId, amountCents: pay.amountCents ?? pay.amount, currency: "BRL", externalReference: ord.id, accountId: "loja-e2e" },
    });
    const sig = "sha256=" + createHmac("sha256", "sandbox-secret").update(rawBody).digest("hex");
    const wh = await page.request.post(`${API}/api/webhooks/sandbox`, { data: rawBody, headers: { "content-type": "application/json", "x-signature": sig } });
    expect(wh.ok(), `webhook sandbox HTTP ${wh.status()}`).toBe(true);
    expect(await wh.text()).toContain('"processed":true');
    // Webhook aplicado pode deixar o pedido em aprovação manual na lista.
    await page.goto(`${ADMIN}/orders`);
    const row0 = page.locator("tr", { hasText: revOrderNumber.replace(/^#/, "") }).first();
    await expect(row0).toBeVisible({ timeout: 15000 });
    const approve0 = row0.getByRole("button", { name: /aprovar pagamento/i });
    if (await approve0.isVisible().catch(() => false)) await approve0.click();
    await page.waitForTimeout(1500);

    // Expede pelo detalhe do pedido: separação (checklist) → envio → entregue.
    await page.goto(`${ADMIN}/orders/${ord.id}`);
    await page.getByRole("button", { name: /iniciar separação/i }).click();
    await expect(page.getByText(/em separação/i).first()).toBeVisible({ timeout: 15000 });
    await page.getByLabel(/Conferir/).first().check();
    await page.getByRole("button", { name: /finalizar separação/i }).click();
    await expect(page.getByText(/preparando envio/i).first()).toBeVisible({ timeout: 15000 });
    await page.getByLabel(/Transportadora/).fill("Correios");
    await page.getByLabel(/Código de rastreio/).fill("QA-TRACK-REV");
    await page.getByLabel(/Prazo estimado/).fill("5");
    await page.getByRole("button", { name: /marcar como enviado/i }).click();
    await expect(page.getByText(/enviado/i).first()).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: /marcar entregue/i }).click();
    await expect(page.getByText(/entregue/i).first()).toBeVisible({ timeout: 15000 });

    // Avalia na loja: nasce pendente (não aparece) até a moderação.
    await page.goto(`${STORE}/demo-e2e-produto`);
    await page.getByRole("radio", { name: "Nota 5" }).click();
    await page.getByLabel(/Título da avaliação/).fill("Ótimo produto");
    await page.getByLabel(/Sua avaliação/).fill("Chegou rápido, qualidade excelente. Recomendo!");
    await page.getByRole("button", { name: /enviar avaliação/i }).click();
    await expect(page.getByText(/Avaliação enviada/)).toBeVisible({ timeout: 15000 });
    await page.reload();
    await expect(page.locator('section[aria-label="Avaliações de clientes"]')).not.toContainText("Ótimo produto");

    // Modera no admin e confere publicada na PDP.
    await page.goto(`${ADMIN}/reviews`);
    await page.getByRole("button", { name: /^aprovar$/i }).first().click();
    await expect(page.getByText(/aprovada e publicada/i)).toBeVisible({ timeout: 15000 });
    await page.goto(`${STORE}/demo-e2e-produto`);
    const section = page.locator('section[aria-label="Avaliações de clientes"]');
    await expect(section).toContainText("Ótimo produto", { timeout: 30_000 });
    await expect(section).toContainText("5,0 de 5");
    await shot(page, "18-avaliacao-publicada");

    // Duplicada do mesmo cliente é recusada com mensagem clara.
    await page.goto(`${STORE}/demo-e2e-produto`);
    await page.getByRole("radio", { name: "Nota 4" }).click();
    await page.getByLabel(/Sua avaliação/).fill("Tentativa duplicada.");
    await page.getByRole("button", { name: /enviar avaliação/i }).click();
    await expect(page.getByText(/já avaliou este produto/i)).toBeVisible({ timeout: 15000 });
  });
});
