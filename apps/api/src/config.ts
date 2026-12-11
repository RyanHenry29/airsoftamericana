/**
 * Configuração tipada — todas as variáveis passam por aqui.
 * Segredos nunca são logados.
 */
import { z } from "zod";
import { classifyPooler } from "./db/pool-mode.js";

const envSchema = z.object({
  API_PORT: z.coerce.number().default(4000),
  API_HOST: z.string().default("0.0.0.0"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().optional().default(""),
  // URL do Postgres usada pelo RUNTIME SERVERLESS (a função na Vercel).
  // Opcional: quando ausente, o runtime usa DATABASE_URL. Defina com o pooler
  // em transaction mode (porta 6543) — o session mode (5432) do Supavisor
  // aceita no máximo 15 clientes simultâneos e estoura em rajada, derrubando
  // a vitrine com 500. O CLI de migrations/bootstrap continua na DATABASE_URL
  // (session mode), porque o advisory lock do ledger é de sessão.
  DATABASE_URL_RUNTIME: z.string().optional().default(""),
  JWT_SECRET: z.string().default("dev-insecure-secret-troque-em-producao"),
  GATEWAY_SECRETS_KEY: z.string().optional().default(""),
  STORE_URL: z.string().default("http://localhost:3000"),
  ADMIN_URL: z.string().default("http://localhost:3001"),
  // SameSite dos cookies de sessão/carrinho. Padrão "strict" (mesmo domínio).
  // "none" (exige Secure) só para fases em que loja, painel e API ficam em
  // domínios registráveis diferentes (ex.: *.vercel.app) — nesse caso o
  // navegador trata cada subdomínio como site distinto. Com domínio próprio
  // (subdomínios do mesmo registrável) volte ao padrão e remova a variável.
  COOKIE_SAMESITE: z.enum(["strict", "lax", "none"]).default("strict"),
  STORE_NAME: z.string().default("Airsoft Americana"),
  STORE_WHATSAPP: z.string().default(""),
  GATEWAY_ACTIVE: z.string().default(""),
  // Melhor Envio (logística). Token direto (painel > Integrações > token) ou
  // fluxo OAuth2 (client id/secret). Sem token, a integração fica desligada e
  // os endpoints respondem 503 rotulado — nunca fingem sucesso.
  MELHOR_ENVIO_ENV: z.enum(["sandbox", "production"]).default("sandbox"),
  MELHOR_ENVIO_TOKEN: z.string().optional().default(""),
  MELHOR_ENVIO_CLIENT_ID: z.string().optional().default(""),
  MELHOR_ENVIO_CLIENT_SECRET: z.string().optional().default(""),
  // Segredo do webhook: o secret do aplicativo Melhor Envio. Vazio = usa o client secret.
  MELHOR_ENVIO_WEBHOOK_SECRET: z.string().optional().default(""),
  MELHOR_ENVIO_USER_AGENT: z.string().optional().default("Airsoft Americana (suporte@airsoftamericana.com.br)"),
  LOG_LEVEL: z.string().default("info"),
  MERCADOPAGO_ACCESS_TOKEN: z.string().optional().default(""),
  /** Segredo do webhook do Mercado Pago (credencial separada do access token). */
  MERCADOPAGO_WEBHOOK_SECRET: z.string().optional().default(""),
  PAGBANK_API_KEY: z.string().optional().default(""),
  CIELO_CLIENT_ID: z.string().optional().default(""),
  CIELO_CLIENT_SECRET: z.string().optional().default(""),
  // Limite de tentativas de acesso (SKILL skill-26). Padrão: login 5/min com
  // bloqueio de 15 min; cadastro 3/h com bloqueio de 24 h. Em dev dá para
  // afrouxar por variável de ambiente sem mexer no código.
  AUTH_LOGIN_MAX: z.coerce.number().default(5),
  AUTH_LOGIN_WINDOW_MS: z.coerce.number().default(60_000),
  AUTH_LOGIN_BLOCK_MS: z.coerce.number().default(15 * 60_000),
  AUTH_REGISTER_MAX: z.coerce.number().default(3),
  AUTH_REGISTER_WINDOW_MS: z.coerce.number().default(60 * 60_000),
  AUTH_REGISTER_BLOCK_MS: z.coerce.number().default(24 * 60 * 60_000),
  // Login do painel: janela curta e bloqueio longo — o admin não pode ficar
  // fora por causa de um carregamento de tela, mas também não pode ser
  // varrido por tentativa automatizada.
  AUTH_ADMIN_MAX: z.coerce.number().default(10),
  AUTH_ADMIN_WINDOW_MS: z.coerce.number().default(60_000),
  AUTH_ADMIN_BLOCK_MS: z.coerce.number().default(15 * 60_000),
  // Guarda global de requisições. O valor cobre uma navegação real da loja
  // (home, catálogo, categorias, carrinho, configurações) sem travar o
  // painel; as rotas de acesso têm limite próprio e mais estrito.
  RATE_LIMIT_MAX: z.coerce.number().default(600),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60_000),
  // Cloudflare Access (opcional) — defesa em profundidade no admin.
  CF_ACCESS_TEAM_DOMAIN: z.string().optional().default(""),
  CF_ACCESS_AUD: z.string().optional().default(""),
  // Supabase Auth (login/cadastro com Google). URL + chave publicável do
  // projeto; a chave é pública por desenho (RLS protege os dados). A API usa
  // para verificar o access token do usuário via /auth/v1/user antes de emitir
  // a sessão aa_customer — nunca confia em identidade vinda só do navegador.
  SUPABASE_URL: z.string().default("https://psswdwsvybsqrflhpuqx.supabase.co"),
  SUPABASE_PUBLISHABLE_KEY: z.string().default("sb_publishable_xDuOZLY4jP46jtlBkGcJgw_MxLCPZYS"),
  // Groq (assistente IA do painel). Opcional por desenho: sem chave a rota
  // responde 503 rotulado "não configurado" — nunca finge integração.
  GROQ_API_KEY: z.string().optional().default(""),
  GROQ_MODEL: z.string().optional().default("qwen/qwen3.8-27b"),
  // Resend (envio de e-mail transacional — redefinição de senha). Opcional por
  // desenho: sem chave a rota responde 503 rotulado "não configurado" — nunca
  // finge que o e-mail saiu. MAIL_FROM precisa ser domínio verificado no Resend.
  RESEND_API_KEY: z.string().optional().default(""),
  MAIL_FROM: z.string().optional().default("Airsoft Americana <no-reply@airsoftamericana.com.br>"),
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Variáveis de ambiente inválidas:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

/** Segredo padrão — nunca válido em produção. */
export const DefaultJwtSecret = "dev-insecure-secret-troque-em-producao";

export interface EnvProblem {
  variable: string;
  message: string;
}

function isLocal(url: string): boolean {
  return /localhost|127\.0\.0\.1|0\.0\.0\.0/.test(url);
}

/**
 * URL que o runtime serverless deve usar para abrir o pool.
 * `DATABASE_URL_RUNTIME` tem precedência; fora de produção, sem ela, cai em
 * `DATABASE_URL`.
 *
 * Em PRODUÇÃO o fallback é PROIBIDO: a `DATABASE_URL` aponta para o pooler em
 * session mode (15 clientes) e o runtime em rajada responderia 500 em tudo
 * (EMAXCONNSESSION). Sem `DATABASE_URL_RUNTIME` configurada, a API não sobe —
 * assim uma configuração esquecida não reativa o Session Mode em silêncio.
 */
export function runtimeDatabaseUrl(env: NodeJS.ProcessEnv): string {
  const runtime = (env.DATABASE_URL_RUNTIME ?? "").trim();
  if (runtime) return runtime;
  if ((env.NODE_ENV ?? "") === "production") {
    throw new Error(
      "DATABASE_URL_RUNTIME ausente em produção — o runtime serverless exige o pooler em " +
        "transaction mode (porta 6543).",
    );
  }
  return (env.DATABASE_URL ?? "").trim();
}

/**
 * Segredo JWT forte o bastante para assinar tokens (e derivar a chave de
 * cifragem de gateway em dev — lib/crypto.ts). Função pura, como
 * assertProductionEnv: devolve os problemas e quem chama decide (exit no boot).
 *
 * Fail-closed em TODO ambiente exceto "test": segredo ausente, padrão de
 * desenvolvimento ou curto (< 32 caracteres) recusa o arranque. Antes, fora
 * de produção o default conhecido era aceito em silêncio — qualquer deploy
 * esquecido de configurar JWT_SECRET subia com segredo público.
 */
export function assertJwtSecretEnv(env: NodeJS.ProcessEnv): EnvProblem[] {
  const problems: EnvProblem[] = [];
  const jwt = (env.JWT_SECRET ?? "").trim();

  if (!jwt) {
    problems.push({
      variable: "JWT_SECRET",
      message:
        "JWT_SECRET ausente — a API não sobe sem segredo de assinatura (fora de teste). Gere com: node -e \"console.log(require('crypto').randomBytes(48).toString('base64url'))\"",
    });
  } else if (jwt === DefaultJwtSecret) {
    problems.push({
      variable: "JWT_SECRET",
      message:
        "JWT_SECRET ainda é o valor padrão de desenvolvimento (conhecido publicamente no código) — troque por um segredo gerado aleatoriamente.",
    });
  } else if (jwt.length < 32) {
    problems.push({
      variable: "JWT_SECRET",
      message:
        `JWT_SECRET fraco — ${jwt.length} caractere(s); o mínimo é 32 caracteres de segredo gerado aleatoriamente. Gere com: node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`,
    });
  }

  return problems;
}

/**
 * Checklist de arranque em produção.
 *
 * Função pura: recebe o ambiente e devolve a lista de problemas. Quem chama
 * decide o que fazer (a API encerra o processo; o teste só confere a lista).
 */
export function assertProductionEnv(env: NodeJS.ProcessEnv): EnvProblem[] {
  const problems: EnvProblem[] = [];

  problems.push(...assertJwtSecretEnv(env));

  const key = (env.GATEWAY_SECRETS_KEY ?? "").trim();
  if (!key) {
    problems.push({
      variable: "GATEWAY_SECRETS_KEY",
      message:
        "GATEWAY_SECRETS_KEY ausente — as credenciais de gateway ficam cifradas no banco e não podem ser lidas sem ela. Gere com: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"",
    });
  } else {
    const decoded = Buffer.from(key, "base64");
    if (decoded.length !== 32) {
      problems.push({
        variable: "GATEWAY_SECRETS_KEY",
        message:
          `GATEWAY_SECRETS_KEY inválida — decodifica em ${decoded.length} byte(s) e a cifragem AES-256-GCM exige exatamente 32 bytes em base64.`,
      });
    }
  }

  if (!(env.DATABASE_URL ?? "").trim()) {
    problems.push({
      variable: "DATABASE_URL",
      message:
        "DATABASE_URL ausente — em produção a API exige Postgres (o PGlite em arquivo é só para desenvolvimento e teste).",
    });
  }

  const runtimeUrl = (env.DATABASE_URL_RUNTIME ?? "").trim();
  if (!runtimeUrl) {
    problems.push({
      variable: "DATABASE_URL_RUNTIME",
      message:
        "DATABASE_URL_RUNTIME ausente — em produção o runtime serverless exige o pooler em transaction mode " +
        "(porta 6543). Sem ela a API cairia na DATABASE_URL (session mode, 5432), que aceita no máximo 15 " +
        "clientes simultâneos e derruba a vitrine com 500 em rajada (EMAXCONNSESSION).",
    });
  } else if (!/^postgres(ql)?:\/\//i.test(runtimeUrl)) {
    problems.push({
      variable: "DATABASE_URL_RUNTIME",
      message:
        "DATABASE_URL_RUNTIME não é uma URL de Postgres — o runtime serverless não conseguiu montar o pool.",
    });
  } else if (classifyPooler(runtimeUrl) === "session") {
    problems.push({
      variable: "DATABASE_URL_RUNTIME",
      message:
        "DATABASE_URL_RUNTIME aponta para o pooler em session mode (porta 5432) — o runtime serverless exige " +
        "transaction mode (porta 6543). A sessão de 15 clientes estoura em rajada (EMAXCONNSESSION).",
    });
  }

  for (const variable of ["STORE_URL", "ADMIN_URL"] as const) {
    const url = (env[variable] ?? "").trim();
    if (!url) {
      problems.push({ variable, message: `${variable} ausente — a loja e o painel precisam da URL pública.` });
      continue;
    }
    if (isLocal(url)) {
      problems.push({
        variable,
        message: `${variable} ainda aponta para localhost (${url}) — em produção a URL pública precisa do domínio real.`,
      });
      continue;
    }
    if (!url.startsWith("https://")) {
      problems.push({
        variable,
        message: `${variable} não é HTTPS (${url}) — cookie de sessão e MFA exigem TLS em produção.`,
      });
    }
  }

  // CSRF obrigatório em produção — desligar explicitamente é recusa de arranque.
  if ((env.NODE_ENV ?? "") === "production" && (env.CSRF_ENFORCE ?? "").toLowerCase() === "false") {
    problems.push({
      variable: "CSRF_ENFORCE",
      message: "CSRF_ENFORCE=false em produção — a API recusou subir. Proteção CSRF é obrigatória no painel.",
    });
  }

  return problems;
}

/**
 * Em produção a API NÃO sobe com configuração incompleta: segredo JWT padrão,
 * chave de criptografia ausente, banco ausente ou URL pública inválida são
 * falhas de arranque, não avisos no log.
 */
if (parsed.data.NODE_ENV === "production") {
  const problems = assertProductionEnv(process.env);
  if (problems.length > 0) {
    console.error(
      `A API recusou subir em produção (${problems.length} problema(s) de configuração):\n` +
        problems.map((p) => `  - [${p.variable}] ${p.message}`).join("\n"),
    );
    process.exit(1);
  }
} else if (parsed.data.NODE_ENV !== "test") {
  // Fail-closed do JWT também fora de produção: sem segredo forte, nem o dev
  // sobe. GATEWAY_SECRETS_KEY NÃO é exigida aqui de propósito — em dev ela é
  // derivada do JWT_SECRET (lib/crypto.ts), e este gate garante que esse JWT
  // é forte. Produção continua exigindo a chave própria (assertProductionEnv).
  const problems = assertJwtSecretEnv(process.env);
  if (problems.length > 0) {
    console.error(
      `A API recusou subir (${problems.length} problema(s) de configuração do segredo JWT):\n` +
        problems.map((p) => `  - [${p.variable}] ${p.message}`).join("\n"),
    );
    process.exit(1);
  }
}

export const config = parsed.data;
export type Config = typeof config;
