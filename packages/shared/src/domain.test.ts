// language: TS, target: vitest
import { describe, it, expect } from "vitest";
import { orderStatusLabel, shipmentEventLabel } from "./domain.js";

describe("rótulos de status", () => {
  it("pedido: traduz estado conhecido e deixa estado novo legível", () => {
    expect(orderStatusLabel("pagamento_aprovado")).toBe("Pagamento aprovado");
    expect(orderStatusLabel("enviado")).toBe("Enviado");
    expect(orderStatusLabel("estado_novo")).toBe("estado novo");
  });

  it("expedição: código do provedor vira texto comercial, nunca inglês cru", () => {
    expect(shipmentEventLabel("postado")).toBe("Objeto postado");
    expect(shipmentEventLabel("out_for_delivery")).toBe("Saiu para entrega");
    expect(shipmentEventLabel("exception")).toBe("Problema na entrega");
    expect(shipmentEventLabel("delivery_exception")).toBe("Problema na entrega");
    expect(shipmentEventLabel("failed")).toBe("Falha na entrega");
    expect(shipmentEventLabel("returned")).toBe("Devolvido ao remetente");
    // Estado de pedido continua valendo na linha do tempo.
    expect(shipmentEventLabel("entregue")).toBe("Entregue");
    // Código desconhecido: legível (sem underscore), não texto de máquina.
    expect(shipmentEventLabel("em_rota_manual")).toBe("em rota manual");
  });
});
