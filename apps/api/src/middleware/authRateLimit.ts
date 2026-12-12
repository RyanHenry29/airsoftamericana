// language: TS, file: apps/api/src/middleware/authRateLimit.ts, target: Fastify 5
/**
 * Limite de tentativas nos endpoints de acesso do cliente.
 *
 * Regras fixas (SKILL → skill-26 "Rate Limiting"):
 *   login    → 5 tentativas por minuto; bloqueio de 15 minutos
 *   cadastro → 3 tentativas por hora; bloqueio de 24 horas
 *
 * A resposta é 429 com header `retry-after` e mensagem que diz o que fazer
 * — o front usa esse tempo para escrever a orientação na tela.
 */
import type { FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import { clientIp } from "../lib/client-ip.js";

type Bucket = {
  hits: number;
  windowEndsAt: number;
  blockedUntil: number;
};

const buckets = new Map<string, Bucket>();

export interface AuthRateLimitRule {
  /** Namespace do limite — mantém login e cadastro em baldes separados. */
  scope: string;
  /** Tentativas permitidas dentro da janela. */
  max: number;
  /** Tamanho da janela em milissegundos. */
  windowMs: number;
  /** Duração do bloqueio quando a janela estoura, em milissegundos. */
  blockMs: number;
  /** Mensagem que o cliente lê — diz o que aconteceu e o que fazer. */
  message: string;
}

function prune(now: number): void {
  for (const [key, bucket] of buckets) {
    if (bucket.blockedUntil <= now && bucket.windowEndsAt <= now) {
      buckets.delete(key);
    }
  }
}

const pruneTimer = setInterval(() => prune(Date.now()), 60_000);
pruneTimer.unref?.();

/**
 * Núcleo do limite — independente do runtime.
 *
 * O handler cru da Vercel e o Fastify precisam do MESMO limite: antes, só o
 * Fastify limitava, e o caminho de produção (login/cadastro/Google no handler
 * cru) ficava sem nenhuma proteção contra força bruta.
 */
export function consumeRateLimit(
  rule: AuthRateLimitRule,
  ip: string,
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const key = `${rule.scope}:${ip}`;
  const bucket = buckets.get(key) ?? {
    hits: 0,
    windowEndsAt: now + rule.windowMs,
    blockedUntil: 0,
  };

  if (now < bucket.blockedUntil) {
    return { allowed: false, retryAfterSeconds: Math.ceil((bucket.blockedUntil - now) / 1000) };
  }

  if (now >= bucket.windowEndsAt) {
    bucket.hits = 0;
    bucket.windowEndsAt = now + rule.windowMs;
  }

  bucket.hits += 1;
  buckets.set(key, bucket);

  if (bucket.hits > rule.max) {
    bucket.blockedUntil = now + rule.blockMs;
    bucket.hits = 0;
    bucket.windowEndsAt = bucket.blockedUntil + rule.windowMs;
    return { allowed: false, retryAfterSeconds: Math.ceil(rule.blockMs / 1000) };
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

/** Limite aplicado a uma requisição — os dois runtimes usam este núcleo. */
export function authRateLimit(rule: AuthRateLimitRule) {
  return async function limit(request: FastifyRequest, reply: FastifyReply) {
    // E2E isolado: evita colisão de balde IP entre specs; lockout de conta (DB) permanece ativo.
    if (process.env.NODE_ENV === "test" && process.env.E2E_READY === "1") return;
    // IP confiável: `x-real-ip` / último item do `x-forwarded-for` (a borda
    // anexa o IP real) — e, quando não houver header nenhum, o `request.ip`
    // que o Fastify calculou. O bucket nunca fica sem chave: cair em
    // "desconhecido" junto para todo mundo quebraria a proteção.
    const ip = clientIp(
      request.headers as Record<string, string | string[] | undefined> | undefined,
      request.ip ?? request.socket?.remoteAddress,
    );
    const { allowed, retryAfterSeconds } = consumeRateLimit(rule, ip);
    if (!allowed) {
      reply.header("retry-after", String(retryAfterSeconds));
      return reply.status(429).send({
        error: {
          code: "rate_limited",
          message: rule.message,
          details: { retryAfterSeconds },
        },
      });
    }
  };
}

/** "15 min" / "24 h" — o texto da tela acompanha o bloqueio configurado. */
export function humanizeWait(ms: number): string {
  if (ms < 60_000) return `${Math.max(1, Math.ceil(ms / 1000))} s`;
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.max(1, Math.round(minutes / 60));
  return `${hours} h`;
}

/**
 * Regras montadas a partir do ambiente — o padrão é o do SKILL, mas dá para
 * afrouxar em desenvolvimento sem mexer no código.
 */
export function loginRateLimitRule(config: Config): AuthRateLimitRule {
  return {
    scope: "auth.login",
    max: config.AUTH_LOGIN_MAX,
    windowMs: config.AUTH_LOGIN_WINDOW_MS,
    blockMs: config.AUTH_LOGIN_BLOCK_MS,
    message: `Muitas tentativas de acesso em pouco tempo. Espera ${humanizeWait(config.AUTH_LOGIN_BLOCK_MS)} antes de tentar de novo.`,
  };
}

export function registerRateLimitRule(config: Config): AuthRateLimitRule {
  return {
    scope: "auth.register",
    max: config.AUTH_REGISTER_MAX,
    windowMs: config.AUTH_REGISTER_WINDOW_MS,
    blockMs: config.AUTH_REGISTER_BLOCK_MS,
    message: `Já criamos conta nesse e-mail mais de uma vez. Espera ${humanizeWait(config.AUTH_REGISTER_BLOCK_MS)} antes de tentar de novo.`,
  };
}

/**
 * "Esqueci a senha". Balde próprio (não disputa com login/cadastro) com os
 * mesmos números do login: segura enumeração por disparo em massa sem punir
 * quem errou o e-mail uma vez.
 */
export function forgotRateLimitRule(config: Config): AuthRateLimitRule {
  return {
    scope: "auth.forgot",
    max: config.AUTH_LOGIN_MAX,
    windowMs: config.AUTH_LOGIN_WINDOW_MS,
    blockMs: config.AUTH_LOGIN_BLOCK_MS,
    message: `Muitas solicitações de redefinição em pouco tempo. Espera ${humanizeWait(config.AUTH_LOGIN_BLOCK_MS)} antes de tentar de novo.`,
  };
}

/**
 * Consulta pública de rastreio. Sem limite, o endpoint vira oráculo para
 * descobrir número de pedido + e-mail (enumeração). 20 consultas por 10 min
 * por IP cobrem o uso legítimo (cliente conferindo o próprio pedido) sem
 * travar quem digitou o e-mail errado uma vez.
 */
export const trackRateLimitRule: AuthRateLimitRule = {
  scope: "store.track",
  max: 20,
  windowMs: 10 * 60_000,
  blockMs: 10 * 60_000,
  message: "Muitas consultas de rastreio em pouco tempo. Espera 10 min antes de tentar de novo.",
};

/**
 * Busca pública (sugestões/autocomplete). Sem limite vira vetor de scraping
 * e carga desnecessária no banco.
 */
export const searchRateLimitRule: AuthRateLimitRule = {
  scope: "store.search",
  max: 60,
  windowMs: 60_000,
  blockMs: 60_000,
  message: "Muitas buscas em pouco tempo. Aguarde um minuto e tente de novo.",
};

/**
 * Aplicação/validação de cupom. Limita tentativa de adivinhar códigos.
 */
export const couponRateLimitRule: AuthRateLimitRule = {
  scope: "store.coupon",
  max: 20,
  windowMs: 60_000,
  blockMs: 5 * 60_000,
  message: "Muitas tentativas de cupom em pouco tempo. Aguarde alguns minutos e tente de novo.",
};

/**
 * Chamados de atendimento (público). Limita spam/flood de tickets e notificações.
 */
export const ticketRateLimitRule: AuthRateLimitRule = {
  scope: "store.ticket",
  max: 5,
  windowMs: 10 * 60_000,
  blockMs: 15 * 60_000,
  message: "Muitos chamados em pouco tempo. Aguarde alguns minutos e tente de novo.",
};

/**
 * Newsletter (público). Limita abuso de inscrição.
 */
export const newsletterRateLimitRule: AuthRateLimitRule = {
  scope: "store.newsletter",
  max: 10,
  windowMs: 10 * 60_000,
  blockMs: 10 * 60_000,
  message: "Muitas inscrições em pouco tempo. Aguarde alguns minutos e tente de novo.",
};

/**
 * Cota��o de frete (p�blico). Limita abuso/scraping de cota��o.
 */
export const shippingQuoteRateLimitRule: AuthRateLimitRule = {
  scope: "store.shippingQuote",
  max: 30,
  windowMs: 60_000,
  blockMs: 5 * 60_000,
  message: "Muitas cota��es de frete em pouco tempo. Aguarde alguns minutos e tente de novo.",
};

/**
 * Checkout (p�blico/autenticado). Limita tentativas de finaliza��o.
 */
export const checkoutRateLimitRule: AuthRateLimitRule = {
  scope: "store.checkout",
  max: 10,
  windowMs: 60_000,
  blockMs: 5 * 60_000,
  message: "Muitas tentativas de finaliza��o em pouco tempo. Aguarde alguns minutos e tente de novo.",
};

/**
 * Redefini��o de senha (consumo do token). Limita for�a bruta contra tokens.
 */
export const resetPasswordRateLimitRule: AuthRateLimitRule = {
  scope: "auth.reset",
  max: 10,
  windowMs: 15 * 60_000,
  blockMs: 15 * 60_000,
  message: "Muitas tentativas de redefini��o de senha em pouco tempo. Aguarde alguns minutos e tente de novo.",
};

/**
 * Muta��es de carrinho (leitura/escrita). Limita abuso automatizado.
 */
export const cartMutationRateLimitRule: AuthRateLimitRule = {
  scope: "store.cart",
  max: 120,
  windowMs: 60_000,
  blockMs: 2 * 60_000,
  message: "Muitas requisi��es de carrinho em pouco tempo. Aguarde um momento e tente de novo.",
};
/**
 * Endpoints autenticados de conta do cliente (pedidos, perfil, endereços, avatar).
 * Limita abuso/DoS em rotas que exigem sessão.
 */
export const customerAccountRateLimitRule: AuthRateLimitRule = {
  scope: "store.account",
  max: 120,
  windowMs: 60_000,
  blockMs: 2 * 60_000,
  message: "Muitas requisições da conta em pouco tempo. Aguarde um momento e tente de novo.",
};

/**
 * Upload de avatar do cliente (payload pesado, base64 até 4MB no body).
 * Mais restrito que as demais rotas de conta.
 */
export const avatarUploadRateLimitRule: AuthRateLimitRule = {
  scope: "store.avatarUpload",
  max: 10,
  windowMs: 10 * 60_000,
  blockMs: 10 * 60_000,
  message: "Muitos envios de foto em pouco tempo. Aguarde alguns minutos e tente de novo.",
};

/**
 * Avalia��es e perguntas de produto. Limita spam.
 */
export const reviewQuestionRateLimitRule: AuthRateLimitRule = {
  scope: "store.reviewQuestion",
  max: 10,
  windowMs: 10 * 60_000,
  blockMs: 10 * 60_000,
  message: "Muitas publica��es em pouco tempo. Aguarde alguns minutos e tente de novo.",
};

/**
 * Login do painel. Escopo próprio: as tentativas no admin não competem com
 * o balde do cliente nem com a guarda global de requisições.
 */
export function adminLoginRateLimitRule(config: Config): AuthRateLimitRule {
  return {
    scope: "auth.admin",
    max: config.AUTH_ADMIN_MAX,
    windowMs: config.AUTH_ADMIN_WINDOW_MS,
    blockMs: config.AUTH_ADMIN_BLOCK_MS,
    message: `Muitas tentativas de acesso ao painel. Espera ${humanizeWait(config.AUTH_ADMIN_BLOCK_MS)} antes de tentar de novo.`,
  };
}

/**
 * Logout (cliente e painel). Sem limite, os dois endpoints viram vetor de
 * flood de auditoria (writeAudit incondicional) e de update de sessão.
 * 30/min cobre o uso legítimo com folga sem travar quem entra e sai seguido.
 */
export const logoutRateLimitRule: AuthRateLimitRule = {
  scope: "auth.logout",
  max: 30,
  windowMs: 60_000,
  blockMs: 5 * 60_000,
  message: "Muitas tentativas de sair em pouco tempo. Aguarde alguns minutos e tente de novo.",
};
