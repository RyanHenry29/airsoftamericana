import { describe, expect, it, vi, afterEach } from "vitest";
import {
  decideGate,
  isPublicPath,
  probeSession,
} from "../apps/admin/src/proxy";

describe("proxy do painel — telas públicas", () => {
  it("autenticação, MFA e convite não exigem sessão", () => {
    expect(isPublicPath("/")).toBe(true);
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/mfa/setup")).toBe(true);
    expect(isPublicPath("/mfa/verify")).toBe(true);
    expect(isPublicPath("/convite")).toBe(true);
  });

  it("rotas de gestão sempre exigem sessão", () => {
    expect(isPublicPath("/dashboard")).toBe(false);
    expect(isPublicPath("/products")).toBe(false);
    expect(isPublicPath("/users")).toBe(false);
    expect(isPublicPath("/orders/123")).toBe(false);
  });
});

describe("proxy do painel — decisão do gate", () => {
  it("sessão autenticada passa direto", () => {
    expect(decideGate("/dashboard", true, "authenticated")).toEqual({
      action: "allow",
    });
  });

  it("sem sessão redireciona para o login limpo", () => {
    expect(decideGate("/orders", false, "unauth")).toEqual({
      action: "redirect",
      path: "/login",
    });
  });

  it("sessão caducada redireciona com o aviso de expiração", () => {
    expect(decideGate("/dashboard", true, "unauth")).toEqual({
      action: "redirect",
      path: "/login?expired=1",
    });
  });

  it("MFA pendente de setup vai para a configuração", () => {
    expect(decideGate("/users", true, "mfa-setup")).toEqual({
      action: "redirect",
      path: "/mfa/setup",
    });
  });

  it("MFA pendente de verificação vai para a confirmação", () => {
    expect(decideGate("/products", true, "mfa-verify")).toEqual({
      action: "redirect",
      path: "/mfa/verify",
    });
  });

  it("API indisponível não derruba o HTML (fail-open de dados)", () => {
    expect(decideGate("/dashboard", true, "unknown")).toEqual({
      action: "allow",
    });
  });

  it("tela pública decide antes da sonda", () => {
    expect(decideGate("/login", false, "unauth")).toEqual({ action: "allow" });
    expect(decideGate("/mfa/verify", true, "unauth")).toEqual({
      action: "allow",
    });
  });
});

describe("proxy do painel — sonda de sessão contra a API", () => {
  afterEach(() => vi.unstubAllGlobals());

  function mockFetch(status: number, body?: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: status >= 200 && status < 300,
        status,
        json: async () => body ?? null,
      }),
    );
  }

  it("401 significa sem sessão", async () => {
    mockFetch(401, { error: { code: "unauthorized", message: "Não autenticado" } });
    expect(await probeSession("token-invalido")).toBe("unauth");
  });

  it("403 MFA_SETUP_REQUIRED identifica o gate de setup", async () => {
    mockFetch(403, { error: { code: "forbidden", message: "MFA_SETUP_REQUIRED" } });
    expect(await probeSession("token")).toBe("mfa-setup");
  });

  it("403 MFA_VERIFY_REQUIRED identifica o gate de verificação", async () => {
    mockFetch(403, { error: { code: "forbidden", message: "MFA_VERIFY_REQUIRED" } });
    expect(await probeSession("token")).toBe("mfa-verify");
  });

  it("403 de RBAC é identidade estabelecida (permissão é da página)", async () => {
    mockFetch(403, { error: { code: "forbidden", message: "Sem permissão para este papel" } });
    expect(await probeSession("token")).toBe("authenticated");
  });

  it("200 confirma a sessão", async () => {
    mockFetch(200, { user: { id: "u1" } });
    expect(await probeSession("token")).toBe("authenticated");
  });

  it("queda de rede vira unknown (disponibilidade, não identidade)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("ECONNREFUSED")),
    );
    expect(await probeSession("token")).toBe("unknown");
  });

  it("encaminha exatamente o cookie da sessão (aa_session)", async () => {
    mockFetch(200, {});
    await probeSession("valor-do-cookie");
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining("/api/admin/me"),
      expect.objectContaining({
        headers: { cookie: "aa_session=valor-do-cookie" },
      }),
    );
  });
});
