import { createRequire } from 'node:module';
import { schema, type Db } from '../db/index.js';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';

interface HealthCheckResult {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  checks: {
    database: HealthCheckStatus;
    api: HealthCheckStatus;
    gateway: HealthCheckStatus;
    paymentQueue: HealthCheckStatus;
  };
  version: string;
}

interface HealthCheckStatus {
  status: 'ok' | 'unhealthy';
  responseTimeMs?: number;
  error?: string;
  detail?: string;
}

const require = createRequire(import.meta.url);

function getVersion(): string {
  try {
    const pkg = require('../../package.json');
    return pkg.version || 'unknown';
  } catch {
    return 'unknown';
  }
}

async function checkDatabase(db: Db): Promise<HealthCheckStatus> {
  const start = Date.now();
  try {
    await db.execute(sql`SELECT 1`);
    return {
      status: 'ok',
      responseTimeMs: Date.now() - start,
    };
  } catch (error) {
    // Público: mensagem fixa (erro real só no log do servidor — não vaza host/query).
    console.error('[healthz] database check failed:', error);
    return {
      status: 'unhealthy',
      responseTimeMs: Date.now() - start,
      error: 'Database connection failed',
    };
  }
}

async function checkApi(): Promise<HealthCheckStatus> {
  const start = Date.now();
  try {
    // Verificar se o processo está respondendo
    const uptime = process.uptime();
    if (uptime < 0) {
      throw new Error('Invalid uptime detected');
    }
    return {
      status: 'ok',
      responseTimeMs: Date.now() - start,
    };
  } catch (error) {
    console.error('[healthz] api check failed:', error);
    return {
      status: 'unhealthy',
      responseTimeMs: Date.now() - start,
      error: 'API check failed',
    };
  }
}

async function checkGateway(db: Db): Promise<HealthCheckStatus> {
  const start = Date.now();
  try {
    // Diagnóstico legível pelo DB: quantos gateways estão habilitados.
    // Nenhum habilitado não derruba o health (dev/seed), mas fica explícito.
    const rows = await db
      .select({ provider: schema.gatewayConfigs.provider })
      .from(schema.gatewayConfigs)
      .where(eq(schema.gatewayConfigs.enabled, true));

    return {
      status: 'ok',
      responseTimeMs: Date.now() - start,
      detail: `enabled_gateways:${rows.length}`,
    };
  } catch (error) {
    console.error('[healthz] gateway check failed:', error);
    return {
      status: 'unhealthy',
      responseTimeMs: Date.now() - start,
      error: 'Gateway check failed',
    };
  }
}

/**
 * Fila de eventos de pagamento (OBS-04): evento pendente parado há mais de
 * 15 min ou dead-letter nas últimas 24h = fila travada/consumidor morto —
 * degrada o health (200) sem derrubar o processo. Contagens no detail para
 * o monitor/alertista externo.
 */
async function checkPaymentQueue(db: Db): Promise<HealthCheckStatus> {
  const start = Date.now();
  try {
    const res = (await db.execute(sql`
      SELECT
        count(*) FILTER (WHERE processed_at IS NULL AND NOT dead_letter)::int AS pending,
        count(*) FILTER (WHERE processed_at IS NULL AND NOT dead_letter AND created_at < now() - interval '15 minutes')::int AS stuck,
        count(*) FILTER (WHERE dead_letter AND created_at > now() - interval '24 hours')::int AS dead24h
      FROM ${schema.paymentEvents}`)) as unknown as {
      rows: Array<{ pending: number; stuck: number; dead24h: number }>;
    };
    const r = res.rows[0] ?? { pending: 0, stuck: 0, dead24h: 0 };
    const bad = Number(r.stuck) > 0 || Number(r.dead24h) > 0;
    return {
      status: bad ? 'unhealthy' : 'ok',
      responseTimeMs: Date.now() - start,
      detail: `pending:${Number(r.pending)} stuck15m:${Number(r.stuck)} dead24h:${Number(r.dead24h)}`,
    };
  } catch (error) {
    console.error('[healthz] payment queue check failed:', error);
    return {
      status: 'unhealthy',
      responseTimeMs: Date.now() - start,
      error: 'Payment queue check failed',
    };
  }
}

// Registro direto (sem fastify-plugin): recebe o `db` do runtime da API —
// o mesmo das rotas — em vez de abrir uma segunda conexão via getDb().
export async function registerHealthDetailed(fastify: FastifyInstance, db: Db): Promise<void> {
  fastify.get('/health/detailed', async (request, reply) => {
    const check = async (): Promise<HealthCheckResult> => {
      const [dbCheck, apiCheck, gatewayCheck, queueCheck] = await Promise.allSettled([
        checkDatabase(db),
        checkApi(),
        checkGateway(db),
        checkPaymentQueue(db),
      ]);

      const database = dbCheck.status === 'fulfilled' ? dbCheck.value : { 
        status: 'unhealthy' as const, 
        error: 'Check failed' 
      };
      
      const api = apiCheck.status === 'fulfilled' ? apiCheck.value : { 
        status: 'unhealthy' as const, 
        error: 'Check failed' 
      };
      
      const gateway = gatewayCheck.status === 'fulfilled' ? gatewayCheck.value : {
        status: 'unhealthy' as const,
        error: 'Check failed'
      };

      const paymentQueue = queueCheck.status === 'fulfilled' ? queueCheck.value : {
        status: 'unhealthy' as const,
        error: 'Check failed'
      };

      // Banco fora = unhealthy (503). API/gateway com falha = degraded (200,
      // o processo está de pé mas algo não responde). Tudo ok = healthy.
      let overallStatus: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
      if (database.status === 'unhealthy') {
        overallStatus = 'unhealthy';
      } else if (api.status === 'unhealthy' || gateway.status === 'unhealthy' || paymentQueue.status === 'unhealthy') {
        overallStatus = 'degraded';
      }

      return {
        status: overallStatus,
        timestamp: new Date().toISOString(),
        checks: { database, api, gateway, paymentQueue },
        version: getVersion(),
      };
    };

    const result = await check();
    
    if (result.status === 'healthy') {
      return result;
    } else if (result.status === 'degraded') {
      return reply.code(200).send(result);
    } else {
      return reply.code(503).send(result);
    }
  });
}