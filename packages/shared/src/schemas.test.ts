import { describe, it, expect } from "vitest";
import { adminCustomerSchema, checkoutSchema, emailSchema, loginSchema, passwordSchema, registerSchema, reviewSchema, updateProfileSchema, savedAddressSchema } from "./schemas.js";
import { formatBrazilianPhone, orderStatusLabel, maskCpf, maskPhone, decodeHtmlEntities, getProductReadiness } from "./domain.js";

describe("rótulos e telefone compartilhados", () => {
  it("formata telefone com DDD e código do país sem duplicar 55", () => {
    expect(formatBrazilianPhone("5519984504992")).toBe("+55 (19) 98450-4992");
    expect(formatBrazilianPhone("(19) 98450-4992")).toBe("+55 (19) 98450-4992");
    expect(formatBrazilianPhone("+55 11 91234-5678")).toBe("+55 (11) 91234-5678");
  });

  it("devolve rótulo comercial para status de pedido", () => {
    expect(orderStatusLabel("pagamento_aprovado")).toBe("Pagamento aprovado");
    expect(orderStatusLabel("preparando_envio")).toBe("Preparando envio");
  });

  it("mascara CPF mantendo só os dois últimos dígitos (idempotente)", () => {
    expect(maskCpf("40856273848")).toBe("***.***.***-48");
    expect(maskCpf("408.562.738-48")).toBe("***.***.***-48");
    expect(maskCpf("***.***.***-48")).toBe("***.***.***-48");
    expect(maskCpf(null)).toBeNull();
    expect(maskCpf("123")).toBe("CPF inválido");
  });

  it("mascara telefone mantendo DDD e final", () => {
    expect(maskPhone("5519984504992")).toBe("+55 (19) 9****-4992");
    expect(maskPhone("(19) 3456-7892")).toBe("+55 (19) ****-7892");
    expect(maskPhone(null)).toBeNull();
  });

  it("decodifica entidades HTML de nomes importados", () => {
    expect(decodeHtmlEntities("G&#038;G")).toBe("G&G");
    expect(decodeHtmlEntities("BB&#8217;S")).toBe("BB’S");
    expect(decodeHtmlEntities("A &amp; B &#x27;C&#x27;")).toBe("A & B 'C'");
  });

  it("produto só está pronto quando todas as verificações passam", () => {
    const ok = { hasSku: true, hasPrice: true, hasImage: true, hasDescription: true, hasShippingData: true, hasCategory: true, ageRuleValid: true };
    expect(getProductReadiness(ok)).toEqual({ ready: true, missing: [] });
    expect(getProductReadiness({ ...ok, hasImage: false, hasShippingData: false })).toEqual({
      ready: false,
      missing: ["hasImage", "hasShippingData"],
    });
  });
});

/** Primeiro erro do Zod — pode não existir, e o teste precisa falhar se faltar. */
function firstMessage(issues: { message: string }[]): string | undefined {
  return issues[0]?.message;
}

describe("schemas de acesso", () => {
  it("recusa e-mail fora do formato com mensagem em português", () => {
    const parsed = emailSchema.safeParse("nao-e-email");
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(firstMessage(parsed.error.issues)).toBe(
        "E-mail inválido — confere o formato",
      );
    }
  });

  it("normaliza o e-mail (trim + lowercase)", () => {
    expect(emailSchema.parse("  Cliente@Demo.COM ")).toBe("cliente@demo.com");
  });

  it("exige nome com 2 caracteres ou mais", () => {
    const parsed = registerSchema.safeParse({
      name: "A",
      email: "cliente@demo.com",
      password: "Cliente123!",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(firstMessage(parsed.error.issues)).toBe("Coloque seu nome completo");
    }
  });

  it("exige nome com pelo menos 2 palavras no cadastro", () => {
    const parsed = registerSchema.safeParse({
      name: "Cliente",
      email: "cliente@demo.com",
      password: "senha123",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(firstMessage(parsed.error.issues)).toBe("Digite nome e sobrenome");
    }
  });

  it("normaliza o nome do cadastro: trim e espaços colapsados", () => {
    const parsed = registerSchema.safeParse({
      name: "  Cliente   Demo  ",
      email: "cliente@demo.com",
      password: "senha123",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.name).toBe("Cliente Demo");
  });

  it("exige letra e número na senha do cadastro (sem exigir maiúscula/símbolo)", () => {
    expect(passwordSchema.safeParse("aaaaaaaa").success).toBe(false);
    expect(passwordSchema.safeParse("12345678").success).toBe(false);
    // minúscula + número basta — mesma régua prometida na tela da loja
    expect(passwordSchema.safeParse("senha123").success).toBe(true);

    const noDigit = registerSchema.safeParse({
      name: "Cliente Demo",
      email: "cliente@demo.com",
      password: "aaaaaaaa",
    });
    expect(noDigit.success).toBe(false);
    if (!noDigit.success) {
      expect(firstMessage(noDigit.error.issues)).toBe("A senha precisa ter pelo menos 1 número");
    }

    const noLetter = registerSchema.safeParse({
      name: "Cliente Demo",
      email: "cliente@demo.com",
      password: "12345678",
    });
    expect(noLetter.success).toBe(false);
    if (!noLetter.success) {
      expect(firstMessage(noLetter.error.issues)).toBe("A senha precisa ter pelo menos 1 letra");
    }
  });

  it("exige senha de no mínimo 8 caracteres no cadastro", () => {
    const parsed = registerSchema.safeParse({
      name: "Cliente Demo",
      email: "cliente@demo.com",
      password: "123",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(firstMessage(parsed.error.issues)).toBe("Mínimo de 8 caracteres");
    }
  });

  it("recusa CPF com quantidade de dígitos diferente de 11", () => {
    const parsed = registerSchema.safeParse({
      name: "Cliente Demo",
      email: "cliente@demo.com",
      password: "Cliente123!",
      cpf: "123",
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(firstMessage(parsed.error.issues)).toBe("CPF deve conter 11 dígitos");
    }
  });

  it("recusa CPF com 11 dígitos mas verificadores inválidos ou repetidos", () => {
    for (const cpf of ["11111111111", "52998224724", "12345678901"]) {
      const parsed = registerSchema.safeParse({
        name: "Cliente Demo",
        email: "cliente@demo.com",
        password: "Cliente123!",
        cpf,
      });
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        expect(firstMessage(parsed.error.issues)).toBe("CPF inválido — confira os dígitos");
      }
    }
    // Válido conhecido (verificadores conferem) passa; omitido/vazio idem.
    const ok = registerSchema.safeParse({
      name: "Cliente Demo",
      email: "cliente@demo.com",
      password: "Cliente123!",
      cpf: "52998224725",
    });
    expect(ok.success).toBe(true);
  });

  it("adminCustomerSchema aplica a mesma régua de CPF (tamanho, depois verificadores)", () => {
    const base = { name: "Cliente Demo", email: "cliente@demo.com" };
    expect(adminCustomerSchema.safeParse({ ...base, cpf: "52998224725" }).success).toBe(true);
    const badDigits = adminCustomerSchema.safeParse({ ...base, cpf: "11111111111" });
    expect(badDigits.success).toBe(false);
    if (!badDigits.success) expect(firstMessage(badDigits.error.issues)).toBe("CPF inválido — confira os dígitos");
    const badSize = adminCustomerSchema.safeParse({ ...base, cpf: "123" });
    expect(badSize.success).toBe(false);
    if (!badSize.success) expect(firstMessage(badSize.error.issues)).toBe("CPF deve conter 11 dígitos");
  });

  it("no login basta a senha existir — a política vale na criação", () => {
    expect(loginSchema.safeParse({ email: "cliente@demo.com", password: "a" }).success).toBe(true);
    expect(loginSchema.safeParse({ email: "cliente@demo.com", password: "" }).success).toBe(false);
  });
});

describe("checkoutSchema (installments)", () => {
  const base = {
    items: [{ variantId: "var-1", quantity: 1 }],
    address: {
      recipient: "Joana Pereira",
      zip: "01310100",
      street: "Avenida Paulista",
      number: "1000",
      neighborhood: "Bela Vista",
      city: "São Paulo",
      state: "SP",
    },
    paymentMethod: "cartao" as const,
    acceptedTerms: true as const,
  };

  it("preserva installments válido (1 a 24) e aceita omitido (vale 1x no servidor)", () => {
    for (const n of [1, 3, 24]) {
      const parsed = checkoutSchema.safeParse({ ...base, installments: n });
      expect(parsed.success).toBe(true);
      if (parsed.success) expect(parsed.data.installments).toBe(n);
    }
    const omitted = checkoutSchema.safeParse(base);
    expect(omitted.success).toBe(true);
    if (omitted.success) expect(omitted.data.installments).toBeUndefined();
  });

  it("guest (compra como visitante) exige CPF com verificadores válidos quando informado", () => {
    const guestBase = { name: "Joana Pereira", email: "joana@demo.com" };
    expect(checkoutSchema.safeParse({ ...base, guest: { ...guestBase, cpf: "52998224725" } }).success).toBe(true);
    expect(checkoutSchema.safeParse({ ...base, guest: guestBase }).success).toBe(true);
    const badDigits = checkoutSchema.safeParse({ ...base, guest: { ...guestBase, cpf: "11111111111" } });
    expect(badDigits.success).toBe(false);
    if (!badDigits.success) {
      const issue = badDigits.error.issues.find((i) => i.path[0] === "guest" && i.path[1] === "cpf");
      expect(issue?.message).toBe("CPF inválido — confira os dígitos");
    }
    const badSize = checkoutSchema.safeParse({ ...base, guest: { ...guestBase, cpf: "123" } });
    expect(badSize.success).toBe(false);
    if (!badSize.success) {
      const issue = badSize.error.issues.find((i) => i.path[0] === "guest" && i.path[1] === "cpf");
      expect(issue?.message).toBe("CPF deve conter 11 dígitos");
    }
  });

  it("recusa installments 0, 25 ou fracionário com mensagem em português", () => {
    for (const n of [0, 25, 2.5]) {
      const parsed = checkoutSchema.safeParse({ ...base, installments: n });
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        const issue = parsed.error.issues.find((i) => i.path[0] === "installments");
        expect(issue?.message).toBe("Número de parcelas inválido (entre 1 e 24)");
      }
    }
  });
});

describe("reviewSchema (avaliação com recomendação e foto opcional)", () => {
  const base = { rating: 5, title: "Ótimo", body: "Recomendo este produto." };

  it("aceita recommended e photo (base64 puro ou dataURL) sem quebrar rating/title/body", () => {
    const pure = reviewSchema.safeParse({ ...base, recommended: true, photo: "aGVsbG8=" });
    expect(pure.success).toBe(true);
    if (pure.success) {
      expect(pure.data.recommended).toBe(true);
      expect(pure.data.photo).toBe("aGVsbG8=");
      expect(pure.data.rating).toBe(5);
    }
    const dataUrl = reviewSchema.safeParse({ ...base, recommended: false, photo: "data:image/jpeg;base64,aGVsbG8=" });
    expect(dataUrl.success).toBe(true);
    // Sem os campos novos, continua válido (retrocompatível).
    expect(reviewSchema.safeParse(base).success).toBe(true);
  });

  it("recusa photo gigante (teto ~2,8 mi de caracteres para 2 MB decodificados)", () => {
    const parsed = reviewSchema.safeParse({ ...base, photo: "a".repeat(2_800_001) });
    expect(parsed.success).toBe(false);
  });

  it("recusa recommended que não é boolean", () => {
    expect(reviewSchema.safeParse({ ...base, recommended: "sim" }).success).toBe(false);
  });
});

describe("schemas da conta (perfil + endereço salvo)", () => {
  it("updateProfileSchema exige nome e aceita CPF/telefone vazios", () => {
    expect(updateProfileSchema.safeParse({ name: "Jo", cpf: "", phone: "" }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ name: "J", cpf: "" }).success).toBe(false);
    const badCpf = updateProfileSchema.safeParse({ name: "Joana Pereira", cpf: "123" });
    expect(badCpf.success).toBe(false);
    if (!badCpf.success) expect(firstMessage(badCpf.error.issues)).toBe("CPF deve conter 11 dígitos");
    const badDigits = updateProfileSchema.safeParse({ name: "Joana Pereira", cpf: "11111111111" });
    expect(badDigits.success).toBe(false);
    if (!badDigits.success) expect(firstMessage(badDigits.error.issues)).toBe("CPF inválido — confira os dígitos");
    expect(updateProfileSchema.safeParse({ name: "Joana Pereira", cpf: "52998224725" }).success).toBe(true);
    const longPhone = updateProfileSchema.safeParse({ name: "Joana Pereira", phone: "9".repeat(21) });
    expect(longPhone.success).toBe(false);
  });

  it("savedAddressSchema valida CEP de 8 dígitos e UF de 2 letras", () => {
    const ok = savedAddressSchema.safeParse({
      recipient: "Joana Pereira",
      zip: "01310100",
      street: "Avenida Paulista",
      number: "1000",
      neighborhood: "Bela Vista",
      city: "São Paulo",
      state: "SP",
      isDefault: true,
    });
    expect(ok.success).toBe(true);
    const badZip = savedAddressSchema.safeParse({
      recipient: "Joana Pereira",
      zip: "01310",
      street: "Avenida Paulista",
      number: "1000",
      neighborhood: "Bela Vista",
      city: "São Paulo",
      state: "SP",
    });
    expect(badZip.success).toBe(false);
    const badState = savedAddressSchema.safeParse({
      recipient: "Joana Pereira",
      zip: "01310100",
      street: "Avenida Paulista",
      number: "1000",
      neighborhood: "Bela Vista",
      city: "São Paulo",
      state: "SÃO PAULO",
    });
    expect(badState.success).toBe(false);
  });
});
