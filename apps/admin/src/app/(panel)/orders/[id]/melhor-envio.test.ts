// language: TS, file: apps/admin/src/app/(panel)/orders/[id]/melhor-envio.test.ts, target: Vitest admin
import { describe, expect, it } from "vitest";
import {
  canBuyMeLabel,
  isMeShipment,
  quoteOptionDeadline,
  quoteOptionTitle,
} from "./melhor-envio";

describe("etiqueta Melhor Envio no detalhe do pedido", () => {
  it("oferece compra apenas nos estados que a API aceita e sem expedição", () => {
    expect(canBuyMeLabel("pagamento_aprovado", false)).toBe(true);
    expect(canBuyMeLabel("separacao", false)).toBe(true);
    expect(canBuyMeLabel("preparando_envio", false)).toBe(true);
    expect(canBuyMeLabel("aguardando_pagamento", false)).toBe(false);
    expect(canBuyMeLabel("enviado", false)).toBe(false);
    expect(canBuyMeLabel("entregue", false)).toBe(false);
  });

  it("expedição existente bloqueia nova compra (a API responde shipment_exists)", () => {
    expect(canBuyMeLabel("preparando_envio", true)).toBe(false);
  });

  it("só reconhece a expedição do provedor pelo marcador dele", () => {
    expect(isMeShipment("melhor_envio")).toBe(true);
    expect(isMeShipment("manual")).toBe(false);
    expect(isMeShipment(null)).toBe(false);
    expect(isMeShipment(undefined)).toBe(false);
  });

  it("monta o título com transportadora quando ela existe", () => {
    expect(quoteOptionTitle({ company: "Correios", name: "PAC" })).toBe("Correios PAC");
    expect(quoteOptionTitle({ company: null, name: "SEDEX" })).toBe("SEDEX");
    expect(quoteOptionTitle({ company: "  ", name: "Jadlog Expressa" })).toBe("Jadlog Expressa");
  });

  it("prazo zero do provedor vira texto honesto, não número inventado", () => {
    expect(quoteOptionDeadline({ deliveryDays: 5 })).toBe("5 dia(s) úteis");
    expect(quoteOptionDeadline({ deliveryDays: 0 })).toBe("Prazo não informado");
  });
});
