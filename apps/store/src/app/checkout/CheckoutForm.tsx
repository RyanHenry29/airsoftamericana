// language: TSX, file: apps/store/src/app/checkout/CheckoutForm.tsx, target: Next.js App Router
// Checkout profissional — dark theme, etapas claras, cálculo no servidor
"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Barcode, CheckCircle2, CreditCard, ShieldCheck, Truck, Zap } from "lucide-react";
import { fetchViaCep, formatCep, isCompleteCep, mergeCepLookup } from "../lib/viacep";
import { formatBRL } from "../lib/store";
import { trackEvent } from "../lib/analytics";

const API_URL = "";

type Pay = "pix" | "cartao" | "boleto";

type ShipOption = { carrier: string; service: string; days: number; priceCents: number; free: boolean };

type CartItem = {
  variantId: string;
  quantity: number;
  ageRestricted?: boolean;
  name?: string;
  slug?: string;
  totalCents?: number;
  imageUrl?: string | null;
};

type CheckoutApiErrorBody = {
  code?: string;
  message?: string;
  /** Forma legada (rota de carrinho): disponível direto no erro. */
  available?: number;
  /** Forma atual do checkout: detalhes aninhados em `error.details`. */
  details?: { available?: number; requested?: number; retryAfterSeconds?: number };
};

/**
 * Traduz o `error.code` do POST /api/checkout para texto claro e acionável.
 * Mesmo padrão de AddToCart/OrderDetailModal (insufficient_stock a partir do
 * `available`), sem vazar código/jargão interno (gateway, cota, idempotência)
 * nem a mensagem sanitizada de internal_error/invalid_input. Só apresentação:
 * payload, preços e regras continuam os mesmos.
 */
function checkoutApiErrorMessage(error: CheckoutApiErrorBody | undefined, status: number): string {
  const code = error?.code ?? "";
  const apiMessage = error?.message?.trim() || undefined;
  switch (code) {
    case "insufficient_stock": {
      const available = error?.details?.available ?? error?.available;
      if (available == null) {
        return apiMessage ?? "Estoque insuficiente para um dos itens. Ajuste as quantidades no carrinho e tente de novo.";
      }
      const requested = error?.details?.requested;
      const itemName = apiMessage?.replace(/^Estoque insuficiente para\s+/i, "").trim();
      const named = itemName && itemName !== apiMessage ? ` (${itemName})` : "";
      if (available > 0) {
        return `Estoque insuficiente${named}: só ${available} unidade${available > 1 ? "s" : ""} em estoque${requested != null && requested > available ? ` e você pediu ${requested}` : ""}. Ajuste as quantidades no carrinho e tente de novo.`;
      }
      return `Sem estoque no momento${named}. Confira o carrinho, ajuste as quantidades e tente de novo — nada foi cobrado ainda.`;
    }
    case "invalid_coupon": {
      if (apiMessage && /mínimo/i.test(apiMessage)) {
        const amount = apiMessage.match(/R\$\s*([\d.]+)/)?.[1];
        const minCents = amount ? Math.round(Number(amount) * 100) : NaN;
        if (Number.isFinite(minCents)) {
          return `Este cupom exige pedido mínimo de ${formatBRL(minCents)}. Adicione itens, use outro cupom ou remova o cupom para continuar sem desconto.`;
        }
      }
      return "Cupom não aplicado — confira o código digitado (validade e pedido mínimo) ou remova o cupom para continuar sem desconto.";
    }
    case "coupon_exhausted":
      return "Este cupom esgotou. Remova o cupom e tente de novo para continuar sem ele.";
    case "guest_email_registered":
      return "Este e-mail já tem conta. Entre na sua conta para continuar a compra — ou finalize com outro e-mail como visitante.";
    case "guest_required":
      return "Informe nome e e-mail para finalizar como visitante, ou entre na sua conta.";
    case "unauthorized":
      return "Entre na conta ou informe seu e-mail para finalizar como visitante.";
    case "no_payment_gateway_enabled":
      return "As formas de pagamento estão indisponíveis no momento. Tente de novo em instantes.";
    case "gateway_unavailable":
      return "O pagamento está indisponível no momento. Tente de novo em instantes ou escolha outra forma de pagamento.";
    case "gateway_unknown_result":
    case "gateway_timeout_resolved":
    case "capture_unknown_result":
      return "Estamos confirmando seu pagamento com a operadora e o pedido fica reservado. Confira em Minha conta → Pedidos antes de tentar de novo, para não duplicar a compra.";
    case "payment_method_unavailable":
      return "Esta forma de pagamento não está disponível no momento. Escolha PIX, cartão ou boleto e tente de novo.";
    case "age_verification_required":
      return "Este pedido tem item com restrição 18+. Informe a data de nascimento e confirme que você tem 18 anos ou mais para continuar.";
    case "product_unavailable":
    case "variant_inactive":
      return apiMessage ?? "Um dos itens não está mais disponível. Confira o carrinho e tente de novo.";
    case "volume_exceeded":
      return "No momento não conseguimos aceitar este pedido. Tente de novo mais tarde — se você já tem um pedido em andamento, ele continua em Minha conta → Pedidos.";
    case "order_conflict":
      return "Muitas compras foram iniciadas ao mesmo tempo. Aguarde um instante e tente de novo.";
    case "checkout_duplicate":
    case "idempotency_key_reuse":
      return "Já estamos processando uma finalização com estes mesmos dados. Confira em Minha conta → Pedidos antes de tentar de novo.";
    case "invalid_input":
      return "Confira os dados preenchidos e tente de novo.";
    case "rate_limited":
      return "Muitas tentativas em pouco tempo. Aguarde alguns instantes e tente de novo.";
    case "not_found":
      return "Um dos itens do carrinho não está mais disponível. Confira o carrinho e tente de novo.";
    default:
      if (status === 429) return "Muitas tentativas em pouco tempo. Aguarde alguns instantes e tente de novo.";
      if (status === 401) return "Entre na conta ou informe seu e-mail para finalizar como visitante.";
      if (code !== "internal_error" && status < 500 && apiMessage) return apiMessage;
      return "Não conseguimos finalizar a compra agora. Confira os dados e tente de novo em instantes.";
  }
}

export function CheckoutForm() {
  const router = useRouter();
  const [pay, setPay] = useState<Pay>("pix");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState<{ number: string; status: string; method: Pay } | null>(null);
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [cartAgeRestricted, setCartAgeRestricted] = useState(false);
  const [subtotalCents, setSubtotalCents] = useState(0);
  const [needLogin, setNeedLogin] = useState(false);
  const [guestEmail, setGuestEmail] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [data, setData] = useState({
    recipient: "",
    zip: "",
    street: "",
    number: "",
    complement: "",
    neighborhood: "",
    city: "",
    state: "",
    notes: "",
    coupon: "",
    terms: false,
    ageConfirmed: false,
  });
  // Consulta ViaCEP no checkout: rua/bairro/cidade/uf vêm prontos, número é do cliente.
  const [zipStatus, setZipStatus] = useState<"idle" | "busy" | "ok" | "miss">("idle");
  const zipDone = useRef("");
  // Condições comerciais para descrever o pagamento (PIX/parcelas) com o número real.
  const [pixPct, setPixPct] = useState(0);
  // Teto de parcelas configurado (settings.installments) — não é a escolha do cliente.
  const [maxInstallments, setMaxInstallments] = useState(1);
  // Parcela mínima configurada (settings.min_installment_cents), em centavos.
  const [minInstallmentCents, setMinInstallmentCents] = useState(0);
  // Escolha no seletor; null até o cliente escolher (vale o maior nº viável).
  const [selectedInstallments, setSelectedInstallments] = useState<number | null>(null);
  const [interestFree, setInterestFree] = useState(true);
  // Frete cotado para o CEP (mesma engine do servidor); a escolha vai no pedido.
  const [shipOptions, setShipOptions] = useState<ShipOption[]>([]);
  const [shipService, setShipService] = useState("");
  const [shipStatus, setShipStatus] = useState<"idle" | "busy" | "ok" | "miss">("idle");
  const shipKey = useRef("");
  // Resumo do erro recebe foco após falha da API/rede (validações de campo
  // focam o próprio campo, como já fazem). O ref síncrono fecha a janela
  // entre o clique/Enter e o re-render que desabilita o botão: sem duplo POST.
  const errorRef = useRef<HTMLParagraphElement | null>(null);
  const focusErrorSummary = useRef(false);
  const submitInFlight = useRef(false);

  useEffect(() => {
    if (!error || !focusErrorSummary.current) return;
    focusErrorSummary.current = false;
    errorRef.current?.focus();
  }, [error]);

  function failCheckout(message: string) {
    focusErrorSummary.current = true;
    setError(message);
  }

  useEffect(() => {
    fetch(`${API_URL}/api/store/settings`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return;
        setPixPct(Number(j.pix_discount_percent ?? 0));
        setMaxInstallments(Math.max(1, Math.floor(Number(j.installments ?? 1)) || 1));
        setMinInstallmentCents(Math.max(0, Math.floor(Number(j.min_installment_cents ?? 0)) || 0));
        setInterestFree(j.installment_interest_free !== false);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const digits = data.zip.replace(/\D/g, "");
    if (digits.length !== 8 || cartItems.length === 0) return;
    const key = digits + "|" + cartItems.map((i) => i.variantId + "x" + i.quantity).join(",");
    if (shipKey.current === key) return;
    shipKey.current = key;
    let alive = true;
    setShipStatus("busy");
    fetch(`${API_URL}/api/shipping/quote`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        zip: digits,
        subtotalCents: 0,
        items: cartItems.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!alive) return;
        const opts = (j?.options ?? []) as ShipOption[];
        if (!opts.length) {
          setShipStatus("miss");
          return;
        }
        setShipOptions(opts);
        setShipStatus("ok");
        const paid = opts.filter((o) => !o.free);
        const def = paid.length ? paid.reduce((a, b) => (a.priceCents <= b.priceCents ? a : b)) : opts[0]!;
        setShipService(def.service);
      })
      .catch(() => {
        if (alive) setShipStatus("miss");
      });
    return () => {
      alive = false;
    };
  }, [data.zip, cartItems]);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`${API_URL}/api/cart`, { credentials: "include" });
        const json = (await res.json().catch(() => ({}))) as { items?: CartItem[]; ageRestricted?: boolean; subtotalCents?: number };
        setCartItems(json.items ?? []);
        setCartAgeRestricted(Boolean(json.ageRestricted));
        setSubtotalCents(json.subtotalCents ?? 0);
        if ((json.items ?? []).length > 0) {
          trackEvent("begin_checkout", { subtotal_cents: json.subtotalCents ?? 0 });
        }
      } catch { /* offline */ }
      try {
        const me = await fetch(`${API_URL}/api/auth/me`, { credentials: "include" });
        const meJson = (await me.json().catch(() => ({}))) as { customer?: unknown };
        // 200 sem customer = visitante sem sessão; 401 = token inválido/expirado.
        if (!me.ok || !meJson.customer) {
          setNeedLogin(true);
        } else {
          // Endereço padrão da conta preenche o formulário (só campos vazios).
          try {
            const adr = await fetch(`${API_URL}/api/customer/addresses`, { credentials: "include" });
            const json = (await adr.json().catch(() => ({}))) as {
              items?: {
                recipient: string;
                zip: string;
                street: string;
                number: string;
                complement: string | null;
                neighborhood: string;
                city: string;
                state: string;
                isDefault: boolean;
              }[];
            };
            // a API devolve o padrão primeiro
            const def = (json.items ?? [])[0];
            if (adr.ok && def) {
              setData((d) => ({
                ...d,
                recipient: d.recipient || def.recipient,
                zip: d.zip || formatCep(def.zip),
                street: d.street || def.street,
                number: d.number || def.number,
                complement: d.complement || def.complement || "",
                neighborhood: d.neighborhood || def.neighborhood,
                city: d.city || def.city,
                state: d.state || def.state,
              }));
            }
          } catch { /* sem endereço salvo: o cliente preenche à mão */ }
        }
      } catch { setNeedLogin(true); }
    }
    load();
  }, []);

  const set = (k: keyof typeof data) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setData((d) => ({ ...d, [k]: e.target.value }));

  function onZipChange(e: React.ChangeEvent<HTMLInputElement>) {
    const masked = formatCep(e.target.value);
    setData((d) => ({ ...d, zip: masked }));
    if (isCompleteCep(masked)) void lookupZip(masked);
  }

  /** Mesma regra da conta: falha ou CEP inexistente vira null e o cliente digita. */
  async function lookupZip(value: string) {
    const digits = value.replace(/\D/g, "");
    if (digits.length !== 8 || zipDone.current === digits) return;
    zipDone.current = digits;
    setZipStatus("busy");
    const found = await fetchViaCep(digits);
    if (!found) {
      setZipStatus("miss");
      return;
    }
    setData((d) => mergeCepLookup(d, found));
    setZipStatus("ok");
  }

  const payOptions: { id: Pay; name: string; desc: string }[] = [
    { id: "pix", name: "PIX", desc: pixPct > 0 ? `−${pixPct}% à vista` : "À vista no PIX" },
    { id: "cartao", name: "Cartão", desc: maxInstallments > 1 ? `em até ${maxInstallments}x${interestFree ? " sem juros" : ""}` : "Cartão de crédito" },
    { id: "boleto", name: "Boleto", desc: "Compensa em 1–2 dias úteis" },
  ];
  const ship = shipOptions.find((o) => o.service === shipService) ?? null;
  const pixDiscount = pay === "pix" && pixPct > 0 ? Math.floor((subtotalCents * pixPct) / 100) : 0;
  const totalEst = subtotalCents - pixDiscount + (ship ? ship.priceCents : 0);
  // Parcelas viáveis no cartão: 1..teto sem parcela abaixo do mínimo — mesma
  // regra do servidor (ceil(total/n) >= min_installment_cents; 1x sempre vale).
  const installmentOptions = Array.from({ length: maxInstallments }, (_, i) => i + 1).filter(
    (n) => n === 1 || minInstallmentCents <= 0 || Math.ceil(totalEst / n) >= minInstallmentCents,
  );
  const maxViableInstallments = installmentOptions[installmentOptions.length - 1] ?? 1;
  // Sem escolha do cliente — ou escolha que ficou inviável quando o total muda
  // (frete) — vale o maior nº viável. Derivado no render, sem efeito de ajuste:
  // o payload nunca leva parcela inviável e não há loop de efeitos.
  const chosenInstallments =
    selectedInstallments != null && installmentOptions.includes(selectedInstallments)
      ? selectedInstallments
      : maxViableInstallments;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || submitInFlight.current) return;
    setError("");
    const required: [keyof typeof data, string][] = [
      ["recipient", "Quem vai receber"],
      ["zip", "CEP"],
      ["street", "Rua"],
      ["number", "Número"],
      ["neighborhood", "Bairro"],
      ["city", "Cidade"],
      ["state", "UF"],
    ];
    const missing = required.filter(([k]) => !String(data[k]).trim());
    if (!missing.some(([k]) => k === "zip") && data.zip.replace(/\D/g, "").length !== 8) {
      missing.unshift(["zip", "CEP com 8 dígitos"]);
    }
    // Alerta único na ordem contato -> endereço -> termos, com foco no primeiro campo.
    const missingFields: [string, string][] = [
      ...(needLogin && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(guestEmail.trim()) ? [["guest-email", "E-mail"] as [string, string]] : []),
      ...missing,
      ...(data.terms ? [] : [["terms", "Termos de compra"] as [string, string]]),
    ];
    if (missingFields.length) {
      setError(`Preencha: ${missingFields.map(([, label]) => label).join(", ")}.`);
      document.getElementById(missingFields[0]![0])?.focus();
      return;
    }
    if (cartAgeRestricted && !data.ageConfirmed) { setError("Confirme que você tem 18 anos ou mais para comprar itens com restrição etária."); document.getElementById("age-confirm")?.focus(); return; }
    if (cartAgeRestricted) {
      const born = new Date(`${birthDate}T12:00:00`);
      const now = new Date();
      let age = now.getFullYear() - born.getFullYear();
      const m = now.getMonth() - born.getMonth();
      if (m < 0 || (m === 0 && now.getDate() < born.getDate())) age--;
      if (!birthDate || Number.isNaN(born.getTime())) {
        setError("Informe sua data de nascimento para comprar itens com restrição etária.");
        document.getElementById("birth-date")?.focus();
        return;
      }
      if (age < 18) { setError("Compra de itens com restrição etária é apenas para maiores de 18 anos."); document.getElementById("birth-date")?.focus(); return; }
    }
    if (cartItems.length === 0) { setError("Seu carrinho está vazio. Adicione um item antes de finalizar."); return; }
    submitInFlight.current = true;
    setBusy(true);
    try {
      const res = await fetch(`${API_URL}/api/checkout`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          items: cartItems.map((i) => ({ variantId: i.variantId, quantity: i.quantity })),
          address: {
            recipient: data.recipient.trim(),
            zip: data.zip.replace(/\D/g, ""),
            street: data.street.trim(),
            number: data.number.trim(),
            complement: data.complement.trim() || undefined,
            neighborhood: data.neighborhood.trim(),
            city: data.city.trim(),
            state: data.state.trim().toUpperCase(),
            country: "BR",
          },
          paymentMethod: pay,
          ...(pay === "cartao" ? { installments: chosenInstallments } : {}),
          ...(shipService ? { shippingService: shipService } : {}),
          couponCode: data.coupon.trim().toUpperCase() || undefined,
          customerNotes: data.notes.trim() || undefined,
          acceptedTerms: true,
          ...(cartAgeRestricted ? { ageConfirmed: true } : {}),
          ...(birthDate ? { birthDate } : {}),
          ...(needLogin && guestEmail.trim()
            ? { guest: { name: data.recipient.trim(), email: guestEmail.trim().toLowerCase() } }
            : {}),
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: CheckoutApiErrorBody;
        orderNumber?: string;
        status?: string;
        payment?: { status?: string };
      };
      if (!res.ok) {
        if (res.status === 401) { setNeedLogin(true); failCheckout(guestEmail.trim() ? "Não foi possível finalizar como visitante. Confira nome, e-mail e data de nascimento." : "Entre na conta ou informe seu e-mail para finalizar como visitante."); return; }
        failCheckout(checkoutApiErrorMessage(json.error, res.status));
        return;
      }
      trackEvent("purchase", { order_number: json.orderNumber ?? "", value_cents: totalEst, method: pay });
      setSuccess({ number: json.orderNumber ?? "", status: json.payment?.status ?? json.status ?? "pendente", method: pay });
      router.refresh();
    } catch { failCheckout("Não conseguimos concluir a comunicação com a loja. Se a compra chegou a ser registrada, confira em Minha conta → Pedidos antes de tentar de novo."); }
    finally { submitInFlight.current = false; setBusy(false); }
  }

  if (success) {
    return (
      <section className="checkout-success-panel" aria-labelledby="pedido-criado-title">
        <CheckCircle2 size={44} className="checkout-success-panel__icon" aria-hidden="true" />
        <h2 id="pedido-criado-title" tabIndex={-1} autoFocus className="checkout-success-panel__title">
          Pedido {success.number} criado
        </h2>
        <p className="checkout-success-panel__text">
          Status: <strong>{success.status}</strong>.{" "}
          {success.method === "pix"
            ? "O PIX copia e cola fica no detalhe do pedido, em Minha conta → Pedidos."
            : success.method === "boleto"
              ? "O boleto fica no detalhe do pedido, em Minha conta → Pedidos."
              : "A análise do cartão pode levar alguns minutos; o status aparece em Minha conta → Pedidos."}
            {needLogin && <> Guarde o número do pedido para acompanhar em Rastreamento com número + e-mail.</>}
        </p>
        <div className="checkout-alert__actions">
          <Link href="/conta/pedidos" className="btn-primary min-h-[44px]">Ver meus pedidos</Link>
          <Link href="/catalogo" className="btn-ghost min-h-[44px]">Continuar comprando</Link>
        </div>
      </section>
    );
  }

  return (
    <form className="checkout-form" onSubmit={onSubmit} noValidate>
      <div className="checkout-form__main">
        {needLogin && (
          <div className="checkout-alert">
            <p className="checkout-alert__title">Finalize como visitante</p>
            <p className="checkout-alert__text">Sem conta você compra com nome, e-mail e endereço — guarde o número do pedido para rastrear. Com conta, tudo fica em Minha conta.</p>
            <div className="checkout-alert__actions">
              <Link href="/entrar" className="btn-primary min-h-[44px]">ENTRAR</Link>
              <Link href="/cadastro" className="btn-ghost min-h-[44px]">Criar conta</Link>
            </div>
          </div>
        )}

        <section className="checkout-section" aria-labelledby="endereco-title">
          <h2 id="endereco-title" className="checkout-section__title">Endereço de entrega</h2>
          <div className="checkout-grid">
            {needLogin && (
              <div className="checkout-field">
                <label htmlFor="guest-email" className="checkout-label">Seu e-mail</label>
                <input id="guest-email" type="email" className="checkout-input text-[1rem]!" autoComplete="email" inputMode="email" spellCheck={false} value={guestEmail} onChange={(e) => setGuestEmail(e.target.value)} required />
              </div>
            )}
            {cartAgeRestricted && (
              <div className="checkout-field">
                <label htmlFor="birth-date" className="checkout-label">Data de nascimento</label>
                <input id="birth-date" type="date" className="checkout-input text-[1rem]!" autoComplete="bday" max={new Date().toISOString().slice(0, 10)} value={birthDate} onChange={(e) => setBirthDate(e.target.value)} required />
              </div>
            )}
            <div className="checkout-field">
              <label htmlFor="recipient" className="checkout-label">Quem vai receber</label>
              <input id="recipient" type="text" className="checkout-input text-[1rem]!" autoComplete="name" value={data.recipient} onChange={set("recipient")} required />
            </div>
            <div className="checkout-field">
              <label htmlFor="zip" className="checkout-label">CEP</label>
              <input
                id="zip"
                type="text"
                spellCheck={false}
                aria-describedby={zipStatus !== "idle" ? "zip-status" : undefined}
                className="checkout-input text-[1rem]!"
                inputMode="numeric"
                placeholder="00000-000"
                autoComplete="postal-code"
                value={data.zip}
                onChange={onZipChange}
                onBlur={() => void lookupZip(data.zip)}
                maxLength={9}
                required
              />
              {zipStatus !== "idle" && (
                <span id="zip-status" role="status" className="checkout-cep-hint">
                  {zipStatus === "busy"
                    ? "Buscando CEP na ViaCEP…"
                    : zipStatus === "ok"
                      ? "Logradouro preenchido — confira e digite o número."
                      : "CEP fora da base — preencha os campos na mão."}
                </span>
              )}
            </div>
            <div className="checkout-field checkout-field--full">
              <label htmlFor="street" className="checkout-label">Rua</label>
              <input id="street" type="text" className="checkout-input text-[1rem]!" autoComplete="address-line1" value={data.street} onChange={set("street")} required />
            </div>
            <div className="checkout-field">
              <label htmlFor="number" className="checkout-label">Número</label>
              <input id="number" type="text" inputMode="numeric" className="checkout-input text-[1rem]!" autoComplete="address-line2" spellCheck={false} value={data.number} onChange={set("number")} required />
            </div>
            <div className="checkout-field">
              <label htmlFor="complement" className="checkout-label">Complemento (opcional)</label>
              <input id="complement" type="text" className="checkout-input text-[1rem]!" autoComplete="address-line3" value={data.complement} onChange={set("complement")} />
            </div>
            <div className="checkout-field">
              <label htmlFor="neighborhood" className="checkout-label">Bairro</label>
              <input id="neighborhood" type="text" className="checkout-input text-[1rem]!" autoComplete="address-level3" value={data.neighborhood} onChange={set("neighborhood")} required />
            </div>
            <div className="checkout-field">
              <label htmlFor="city" className="checkout-label">Cidade</label>
              <input id="city" type="text" className="checkout-input text-[1rem]!" autoComplete="address-level2" value={data.city} onChange={set("city")} required />
            </div>
            <div className="checkout-field">
              <label htmlFor="state" className="checkout-label">UF</label>
              <input id="state" type="text" className="checkout-input text-[1rem]!" autoComplete="address-level1" autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={2} placeholder="SP" value={data.state} onChange={set("state")} required />
            </div>
          </div>
        </section>

        <section className="checkout-section" aria-labelledby="entrega-title">
          <h2 id="entrega-title" className="checkout-section__title">Entrega</h2>
          {shipStatus === "busy" && <p className="checkout-note" role="status">Consultando frete para o CEP informado…</p>}
          {shipStatus === "miss" && <p className="checkout-note" role="status">Não foi possível consultar agora — o frete é calculado na finalização.</p>}
          {shipStatus === "idle" && <p className="checkout-note" role="status">Informe o CEP para ver prazos e valores de entrega.</p>}
          {shipStatus === "ok" && (
            <div className="checkout-pay-options" role="radiogroup" aria-label="Escolha a entrega">
              {shipOptions.map((o) => {
                const key = `${o.carrier}-${o.service}`;
                const on = shipService === o.service;
                return (
                  <button
                    key={key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={`checkout-pay-option${on ? " is-active" : ""}`}
                    onClick={() => setShipService(o.service)}
                  >
                    <span className="checkout-pay-ico" aria-hidden="true"><Truck size={20} /></span>
                    <span className="checkout-pay-text">
                      <span className="checkout-pay-name">{o.carrier} — {o.service}</span>
                      <span className="checkout-pay-desc">{o.service === "Retirar na loja" ? "retire na loja" : `${o.days} ${o.days === 1 ? "dia útil" : "dias úteis"}`}</span>
                    </span>
                    <span className="checkout-ship-price">{o.free ? "Grátis" : formatBRL(o.priceCents)}</span>
                    <span className="checkout-pay-radio" aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className="checkout-section" aria-labelledby="pagamento-title">
          <h2 id="pagamento-title" className="checkout-section__title">Forma de pagamento</h2>
          <div className="checkout-pay-options" role="radiogroup" aria-label="Escolha a forma de pagamento">
            {payOptions.map((o) => (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={pay === o.id}
                className={`checkout-pay-option ${pay === o.id ? "is-active" : ""}`}
                onClick={() => setPay(o.id)}
              >
                <span className="checkout-pay-ico" aria-hidden="true">
                  {o.id === "pix" ? <Zap size={20} /> : o.id === "cartao" ? <CreditCard size={20} /> : <Barcode size={20} />}
                </span>
                <span className="checkout-pay-text">
                  <span className="checkout-pay-name">
                    {o.name}
                    {o.id === "pix" && pixPct > 0 ? <span className="checkout-pay-badge">Melhor valor</span> : null}
                  </span>
                  <span className="checkout-pay-desc">{o.desc}</span>
                </span>
                <span className="checkout-pay-radio" aria-hidden="true" />
              </button>
            ))}
          </div>
          {pay === "cartao" && maxInstallments > 1 && (
            <div className="checkout-field">
              <label htmlFor="installments" className="checkout-label">Parcelas</label>
              <select
                id="installments"
                className="checkout-input min-h-[44px] text-[1rem]!"
                value={chosenInstallments}
                onChange={(e) => setSelectedInstallments(Number(e.target.value))}
                aria-describedby={totalEst > 0 && maxViableInstallments < maxInstallments ? "installments-min-hint" : undefined}
              >
                {installmentOptions.map((n) => {
                  const valueCents = Math.ceil(totalEst / n);
                  return (
                    <option key={n} value={n}>
                      {valueCents > 0 ? `${n}x de ${formatBRL(valueCents)}` : `${n}x`}
                    </option>
                  );
                })}
              </select>
              {totalEst > 0 && maxViableInstallments < maxInstallments && (
                <span id="installments-min-hint" className="checkout-note" role="status">
                  Parcela mínima de {formatBRL(minInstallmentCents)} neste pedido.
                </span>
              )}
            </div>
          )}
        </section>

        <section className="checkout-section" aria-labelledby="extras-title">
          <h2 id="extras-title" className="checkout-section__title">Cupom e observações</h2>
          <div className="checkout-grid">
            <div className="checkout-field">
              <label htmlFor="coupon" className="checkout-label">Cupom (opcional)</label>
              <input id="coupon" type="text" className="checkout-input text-[1rem]!" autoComplete="off" autoCorrect="off" autoCapitalize="characters" spellCheck={false} placeholder="Código do cupom" value={data.coupon} onChange={set("coupon")} />
            </div>
            <div className="checkout-field">
              <label htmlFor="notes" className="checkout-label">Observações (opcional)</label>
              <textarea id="notes" className="checkout-input text-[1rem]!" rows={2} value={data.notes} onChange={set("notes")} />
            </div>
          </div>
        </section>

        <fieldset className="checkout-terms">
          <legend className="checkout-terms__legend">Confirmações</legend>
          <label className="checkout-checkbox min-h-[44px]">
            <input
              id="terms"
              type="checkbox"
              className="checkout-checkbox__input"
              checked={data.terms}
              onChange={(e) => setData({ ...data, terms: e.target.checked })}
              required
            />
            <span className="checkout-checkbox__text">
              Li e aceito os termos de compra e a política de entrega/troca. (Versão 1.0 — registrada com horário e IP no pedido.)
            </span>
          </label>

          {cartAgeRestricted && (
            <label className="checkout-checkbox checkout-checkbox--age min-h-[44px]">
              <input
                id="age-confirm"
                type="checkbox"
                className="checkout-checkbox__input"
                checked={data.ageConfirmed}
                onChange={(e) => setData({ ...data, ageConfirmed: e.target.checked })}
                required
              />
              <span className="checkout-checkbox__text">
                Confirmo que tenho 18 anos ou mais. Este pedido contém itens com restrição etária (airsoft/pressão) e a venda exige maioridade.
              </span>
            </label>
          )}
        </fieldset>

        {error && (
          <p ref={errorRef} tabIndex={-1} className="checkout-error focus:outline-2 focus:outline-solid focus:outline-offset-2" role="alert" aria-live="assertive" aria-atomic="true">
            {error}
          </p>
        )}
      </div>

      <aside className="checkout-summary" aria-labelledby="resumo-title">
        <h2 id="resumo-title" className="checkout-summary__title">Resumo do pedido</h2>

        {cartItems.length > 0 && (
          <ul className="checkout-items">
            {cartItems.map((item) => (
              <li key={item.variantId} className="checkout-item">
                {item.imageUrl ? (
                  <Image src={item.imageUrl} alt="" width={44} height={44} className="checkout-item__img" />
                ) : (
                  <span className="checkout-item__img checkout-item__img--empty" aria-hidden="true">
                    {(item.name ?? "?").slice(0, 2).toUpperCase()}
                  </span>
                )}
                <span className="checkout-item__name">
                  {item.name ?? item.variantId} <span className="checkout-item__qty">× {item.quantity}</span>
                </span>
                <span className="checkout-item__price">{item.totalCents != null ? formatBRL(item.totalCents) : "—"}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="checkout-summary__row">
          <span className="checkout-summary__label">Pagamento</span>
          <span className="checkout-summary__value checkout-summary__value--highlight">{pay.toUpperCase()}</span>
        </div>

        <div className="checkout-summary__row">
          <span className="checkout-summary__label">Subtotal</span>
          <span className="checkout-summary__value">{subtotalCents > 0 ? formatBRL(subtotalCents) : "—"}</span>
        </div>

        {pixDiscount > 0 && (
          <div className="checkout-summary__row">
            <span className="checkout-summary__label">Desconto PIX (−{pixPct}%)</span>
            <span className="checkout-summary__value checkout-summary__value--highlight">−{formatBRL(pixDiscount)}</span>
          </div>
        )}

        {data.coupon.trim() && (
          <div className="checkout-summary__row">
            <span className="checkout-summary__label">Cupom {data.coupon.trim().toUpperCase()}</span>
            <span className="checkout-summary__value">na confirmação</span>
          </div>
        )}

        <div className="checkout-summary__row">
          <span className="checkout-summary__label">Frete{ship ? ` · ${ship.service}` : ""}</span>
          <span className="checkout-summary__value">
            {ship ? (ship.free ? "Grátis" : formatBRL(ship.priceCents)) : "com o CEP"}
          </span>
        </div>

        <div className="checkout-summary__row checkout-summary__row--total">
          <span className="checkout-summary__label">Total estimado</span>
          <strong className="checkout-summary__value checkout-summary__value--total" aria-live="polite" aria-atomic="true">
            {subtotalCents > 0 ? formatBRL(totalEst) : "—"}
          </strong>
        </div>

        <button type="submit" className="btn-primary checkout-submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? "Finalizando…" : "Finalizar compra"}
        </button>

        <p className="checkout-note">Preços, frete e totais recalculados no servidor. Você confirma só depois.</p>

        <div className="checkout-perks">
          <div className="checkout-perk"><ShieldCheck size={18} aria-hidden="true" /><span>Troca em 7 dias</span></div>
          <div className="checkout-perk"><Truck size={18} aria-hidden="true" /><span>Envio para todo o Brasil</span></div>
          {pixPct > 0 && (
            <div className="checkout-perk"><Zap size={18} aria-hidden="true" /><span>PIX −{pixPct}%</span></div>
          )}
        </div>
      </aside>

      <div className="checkout-stickybar">
        <span className="checkout-stickybar__label">
          Total estimado
          <strong>{subtotalCents > 0 ? formatBRL(totalEst) : "—"}</strong>
        </span>
        <button type="submit" className="btn-primary checkout-stickybar__btn" disabled={busy} aria-busy={busy || undefined}>
          {busy ? "Finalizando…" : "Finalizar compra"}
        </button>
      </div>
    </form>
  );
}