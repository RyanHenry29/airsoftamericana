// language: TS, file: apps/api/src/services/revalidate-store.test.ts, target: vitest
import { describe, expect, it, vi } from "vitest";
import { notifyStoreRevalidate } from "./revalidate-store.js";

function stubFetch(ok = true) {
  return vi.fn(async (_url: unknown, _init?: RequestInit) => ({ ok, status: ok ? 200 : 500 }) as unknown as Response);
}

describe("notifyStoreRevalidate", () => {
  it("sem segredo configurado é no-op e não chama a loja", async () => {
    const fetchImpl = stubFetch();
    const sent = await notifyStoreRevalidate(["/"], { fetchImpl, env: {} });
    expect(sent).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("com segredo, posta no endpoint padrão com header e caminhos", async () => {
    const fetchImpl = stubFetch();
    const sent = await notifyStoreRevalidate(["/", "/catalogo"], {
      fetchImpl,
      env: { REVALIDATE_SECRET: "segredo-teste" },
    });
    expect(sent).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("https://airsoftamericana.vercel.app/api/revalidate");
    expect(init?.method).toBe("POST");
    expect((init?.headers as unknown as Record<string, string>)["x-revalidate-secret"]).toBe("segredo-teste");
    expect(JSON.parse(String(init?.body))).toEqual({ paths: ["/", "/catalogo"] });
  });

  it("respeita STORE_REVALIDATE_URL customizada", async () => {
    const fetchImpl = stubFetch();
    await notifyStoreRevalidate(["/"], {
      fetchImpl,
      env: { REVALIDATE_SECRET: "s", STORE_REVALIDATE_URL: "https://loja.exemplo.test/api/revalidate" },
    });
    expect(fetchImpl.mock.calls[0]![0]).toBe("https://loja.exemplo.test/api/revalidate");
  });

  it("resposta de erro da loja vira false, nunca lança", async () => {
    const fetchImpl = stubFetch(false);
    await expect(
      notifyStoreRevalidate(["/"], { fetchImpl, env: { REVALIDATE_SECRET: "s" } }),
    ).resolves.toBe(false);
  });

  it("falha de rede vira false, nunca lança", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    await expect(
      notifyStoreRevalidate(["/"], { fetchImpl, env: { REVALIDATE_SECRET: "s" } }),
    ).resolves.toBe(false);
  });
});
