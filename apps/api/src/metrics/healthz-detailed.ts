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
    return {
      status: 'unhealthy',
      responseTimeMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'Database connection failed',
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
    return {
      status: 'unhealthy',
      responseTimeMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'API check failed',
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
    return {
      status: 'unhealthy',
      responseTimeMs: Date.now() - start,
      error: error instanceof Error ? error.message : 'Gateway check failed',
    };
  }
}

// Registro direto (sem fastify-plugin): recebe o `db` do runtime da API —
// o mesmo das rotas — em vez de abrir uma segunda conexão via getDb().
export async function registerHealthDetailed(fastify: FastifyInstance, db: Db): Promise<void> {
  fastify.get('/health/detailed', async (request, reply) => {
    const check = async (): Promise<HealthCheckResult> => {
      const [dbCheck, apiCheck, gatewayCheck] = await Promise.allSettled([
        checkDatabase(db),
        checkApi(),
        checkGateway(db),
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

      // Banco fora = unhealthy (503). API/gateway com falha = degraded (200,
      // o processo está de pé mas algo não responde). Tudo ok = healthy.
      let overallStatus: 'healthy' | 'degraded' | 'unhealthy' = 'healthy';
      if (database.status === 'unhealthy') {
        overallStatus = 'unhealthy';
      } else if (api.status === 'unhealthy' || gateway.status === 'unhealthy') {
        overallStatus = 'degraded';
      }

      return {
        status: overallStatus,
        timestamp: new Date().toISOString(),
        checks: { database, api, gateway },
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