// language: TS, file: apps/api/src/load-env-local.test.ts, target: vitest
import { describe, it, expect } from "vitest";
import { parseEnvContent } from "./load-env-local.js";

describe("parseEnvContent", () => {
  it("ignora comentários/vazias e apara valores", () => {
    expect(parseEnvContent("# comentário\n\nRESEND_API_KEY= abc \n")).toEqual({ RESEND_API_KEY: "abc" });
  });

  it("remove aspas e prefixo export", () => {
    expect(parseEnvContent('export MAIL_FROM="Loja <a@b.com>"\nOUTRO=\'x=y\'')).toEqual({
      MAIL_FROM: "Loja <a@b.com>",
      OUTRO: "x=y",
    });
  });

  it("ignora linhas sem chave válida", () => {
    expect(parseEnvContent("sem-igual\n=foo\nOK=1")).toEqual({ OK: "1" });
  });
});
