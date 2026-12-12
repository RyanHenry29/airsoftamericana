// language: TS, file: vitest/auth-validation.test.ts, target: vitest (suite da raiz)
// Validação dos formulários de acesso da loja, testada na interface pública
// (validateAuthField/validateAuthValues/passwordStrength/máscaras). Os
// esperados são literais da copy visível ao usuário e dos formatos públicos
// (CPF 000.000.000-00, fone (00) 00000-0000) — nunca recalculados pela impl.
import { describe, it, expect } from "vitest";
import {
  validateAuthField,
  validateAuthValues,
  passwordStrength,
  maskCpf,
  maskPhone,
  type AuthValues,
} from "../apps/store/src/app/lib/authValidation";

const validValues: AuthValues = {
  name: "Maria Silva",
  email: "maria@loja.com.br",
  phone: "(19) 98450-4992",
  // CPF matematicamente válido (dígitos verificadores conferem).
  cpf: "52998224725",
  password: "segredo123",
  confirm: "segredo123",
};

describe("validateAuthField — nome", () => {
  it("exige nome completo", () => {
    expect(validateAuthField("name", "")).toBe("Coloca seu nome completo, igual ao documento.");
    expect(validateAuthField("name", " A ")).toBe("Coloca seu nome completo, igual ao documento.");
  });

  it("aceita nome comum e barra os extremos", () => {
    expect(validateAuthField("name", "Maria Silva")).toBe("");
    expect(validateAuthField("name", "  Maria   Silva  ")).toBe("");
    expect(validateAuthField("name", "x".repeat(121))).toBe("O nome pode ter até 120 caracteres.");
  });

  it("exige nome com pelo menos 2 palavras", () => {
    expect(validateAuthField("name", "Maria")).toBe("Coloca seu nome completo, igual ao documento.");
  });
});

describe("validateAuthField — e-mail", () => {
  it("exige e-mail e rejeita formato sem domínio válido", () => {
    expect(validateAuthField("email", "")).toBe("Digite o e-mail da sua conta.");
    expect(validateAuthField("email", "maria@loja")).toBe(
      "Esse e-mail não está no formato certo. Ex.: nome@dominio.com.br",
    );
    expect(validateAuthField("email", "maria@loja.c")).toBe(
      "Esse e-mail não está no formato certo. Ex.: nome@dominio.com.br",
    );
  });

  it("aceita endereço comum, com espaços nas bordas", () => {
    expect(validateAuthField("email", " maria@loja.com.br ")).toBe("");
  });
});

describe("validateAuthField — senha e confirmação", () => {
  it("exige 8–128 caracteres", () => {
    expect(validateAuthField("password", "")).toBe("Digite sua senha.");
    expect(validateAuthField("password", "curta12")).toBe("A senha precisa de no mínimo 8 caracteres.");
    expect(validateAuthField("password", "x".repeat(129))).toBe("A senha pode ter até 128 caracteres.");
    expect(validateAuthField("password", "segredo123")).toBe("");
  });

  it("exige pelo menos 1 letra e 1 número", () => {
    expect(validateAuthField("password", "aaaaaaaa")).toBe("A senha precisa ter pelo menos 1 letra e 1 número.");
    expect(validateAuthField("password", "12345678")).toBe("A senha precisa ter pelo menos 1 letra e 1 número.");
  });

  it("confirmação isolada só cobra preenchimento (cruzamento é no formulário)", () => {
    expect(validateAuthField("confirm", "")).toBe("Repete a senha pra gente conferir.");
    expect(validateAuthField("confirm", "qualquer")).toBe("");
  });
});

describe("validateAuthField — CPF e telefone (opcionais)", () => {
  it("CPF em branco é válido; fora de 11 dígitos, não", () => {
    expect(validateAuthField("cpf", "")).toBe("");
    expect(validateAuthField("cpf", "52998224725")).toBe("");
    expect(validateAuthField("cpf", "529.982.247-25")).toBe("");
    expect(validateAuthField("cpf", "1234567890")).toBe("O CPF tem 11 dígitos — ou deixa em branco.");
    // Tamanho vem primeiro: 10 dígitos repetidos ainda é erro de tamanho.
    expect(validateAuthField("cpf", "1111111111")).toBe("O CPF tem 11 dígitos — ou deixa em branco.");
  });

  it("CPF com 11 dígitos mas verificadores errados (ou repetidos) é recusado", () => {
    expect(validateAuthField("cpf", "111.111.111-11")).toBe("Esse CPF não é válido. Confere os dígitos.");
    expect(validateAuthField("cpf", "11111111111")).toBe("Esse CPF não é válido. Confere os dígitos.");
    // Mesmo base válida, último dígito trocado: verificador não confere.
    expect(validateAuthField("cpf", "52998224724")).toBe("Esse CPF não é válido. Confere os dígitos.");
    expect(validateAuthField("cpf", "12345678901")).toBe("Esse CPF não é válido. Confere os dígitos.");
  });

  it("telefone em branco é válido; mais de 11 dígitos, não", () => {
    expect(validateAuthField("phone", "")).toBe("");
    expect(validateAuthField("phone", "(19) 98450-4992")).toBe("");
    expect(validateAuthField("phone", "199845049921")).toBe("O telefone tem até 11 dígitos.");
  });
});

describe("validateAuthValues — formulário inteiro", () => {
  it("valores válidos não geram erros", () => {
    expect(validateAuthValues(validValues)).toEqual({});
  });

  it("confirmação diferente da senha é o erro de cruzamento", () => {
    const errors = validateAuthValues({ ...validValues, confirm: "outra-senha" });
    expect(errors.confirm).toBe("As senhas não batem. Repete a segunda.");
  });

  it("confirmação vazia mostra o erro de preenchimento, não o de cruzamento", () => {
    const errors = validateAuthValues({ ...validValues, confirm: "" });
    expect(errors.confirm).toBe("Repete a senha pra gente conferir.");
  });
});

describe("passwordStrength — regras públicas de pontuação", () => {
  it("vazia é nível 0 rotulado", () => {
    expect(passwordStrength("")).toEqual({ level: 0, label: "Sem senha" });
  });

  it("soma tamanho, caixa mista e símbolo-com-dígito até o teto 4", () => {
    expect(passwordStrength("abcdefgh")).toEqual({ level: 1, label: "Fraca" });
    expect(passwordStrength("Abcdefgh")).toEqual({ level: 2, label: "Razoável" });
    expect(passwordStrength("Abcdefgh1234")).toEqual({ level: 3, label: "Forte" });
    expect(passwordStrength("Abcdefgh1234!")).toEqual({ level: 4, label: "Alta" });
  });
});

describe("máscaras progressivas", () => {
  it("CPF: 000 → 000.000 → 000.000.000 → 000.000.000-00, truncando o excedente", () => {
    expect(maskCpf("")).toBe("");
    expect(maskCpf("123")).toBe("123");
    expect(maskCpf("1234")).toBe("123.4");
    expect(maskCpf("12345678901")).toBe("123.456.789-01");
    expect(maskCpf("12345678901999")).toBe("123.456.789-01");
    expect(maskCpf("abc123def456")).toBe("123.456");
  });

  it("telefone: abre parêntese, separa prefixo e hífen no 10º/11º dígito", () => {
    expect(maskPhone("")).toBe("");
    expect(maskPhone("1")).toBe("(1");
    expect(maskPhone("199")).toBe("(19) 9");
    // Fixo (10 dígitos): 4+4 — "(19) 3222-1234", nunca "(19) 32221-234".
    expect(maskPhone("1932221234")).toBe("(19) 3222-1234");
    expect(maskPhone("1933224455")).toBe("(19) 3322-4455");
    // Celular (11 dígitos): 5+4.
    expect(maskPhone("19984504992")).toBe("(19) 98450-4992");
  });
});
