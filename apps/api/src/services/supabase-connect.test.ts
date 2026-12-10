// language: TS, file: apps/api/src/services/supabase-connect.test.ts, target: vitest
// Cascata de credencial do Storage: Connect (runtime Vercel) → env service
// role (dev) → erro rotulado. fetch mockado — nenhuma rede real.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { uploadProductImageToStorage } from "./supabase-connect.js";

const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalKey === undefined) delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  else process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
});

describe("uploadProductImageToStorage", () => {
  it("sem Connect nem env: erro storage_not_configured (chamador responde 503)", async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const fetchFn = vi.fn(async () => ({ ok: true, status: 200, text: async () => "" }));
    vi.stubGlobal("fetch", fetchFn as never);
    await expect(uploadProductImageToStorage({ buf: Buffer.from("x"), mime: "image/jpeg", userId: "u1" }))
      .rejects.toThrow(/storage_not_configured/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("com env de serviço: PUT no bucket com Bearer do env e URL pública montada", async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "svc-test-key";
    const fetchFn = vi.fn(async () => ({ ok: true, status: 200, text: async () => "" }));
    vi.stubGlobal("fetch", fetchFn as never);
    const out = await uploadProductImageToStorage({ buf: Buffer.from("fake-jpeg"), mime: "image/jpeg", userId: "u1" });
    expect(out.via).toBe("service-role");
    expect(out.path).toMatch(/^admin\/[0-9a-f-]+\.jpg$/);
    expect(out.url).toContain("/storage/v1/object/public/produtos/admin/");
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer svc-test-key");
    expect((init.headers as Record<string, string>)["content-type"]).toBe("image/jpeg");
  });

  it("HTTP de erro do storage vira storage_upload_failed (chamador responde 502)", async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = "svc-test-key";
    const fetchFn = vi.fn(async () => ({ ok: false, status: 403, text: async () => '{"message":"denied"}' }));
    vi.stubGlobal("fetch", fetchFn as never);
    await expect(uploadProductImageToStorage({ buf: Buffer.from("x"), mime: "image/png", userId: "u1" }))
      .rejects.toThrow(/storage_upload_failed: HTTP 403/);
  });
});
