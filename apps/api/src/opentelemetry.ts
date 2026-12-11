import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { PrometheusExporter } from '@opentelemetry/exporter-prometheus';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { SemanticResourceAttributes } from '@opentelemetry/semantic-conventions';

// Configurar logging de diagnóstico
diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.ERROR);

const serviceName = process.env.OTEL_SERVICE_NAME || 'airsoft-api';
const serviceVersion = process.env.OTEL_SERVICE_VERSION || '1.0.0';

const prometheusPortRaw = Number(process.env.OTEL_PROMETHEUS_PORT || '9090');
const prometheusPort =
  Number.isInteger(prometheusPortRaw) && prometheusPortRaw >= 1 && prometheusPortRaw <= 65535
    ? prometheusPortRaw
    : 9090;

const prometheusExporter = new PrometheusExporter(
  {
    // Loopback apenas: /metrics expõe telemetria interna sem autenticação —
    // fora da máquina só via túnel/proxy. (O exporter aceita `host`;
    // sem ele o bind é em todas as interfaces.)
    host: '127.0.0.1',
    port: prometheusPort,
    endpoint: '/metrics',
    // Sem `preventServerStart`, o servidor HTTP do exporter sobe no construtor.
  },
  (err) => {
    if (err) console.error(`Prometheus exporter falhou na porta ${prometheusPort}:`, err);
  },
);

// Traces só saem com collector configurado — sem endpoint, nenhum span é
// enviado para lugar nenhum (nada de ruído para localhost:4318 por padrão).
const otlpEndpoint =
  process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || process.env.OTEL_EXPORTER_OTLP_ENDPOINT || '';
const traceExporter = otlpEndpoint ? new OTLPTraceExporter({ url: otlpEndpoint }) : undefined;

export const otelSdk = new NodeSDK({
  resource: resourceFromAttributes({
    [SemanticResourceAttributes.SERVICE_NAME]: serviceName,
    [SemanticResourceAttributes.SERVICE_VERSION]: serviceVersion,
    [SemanticResourceAttributes.SERVICE_NAMESPACE]: 'airsoft-americana',
  }),
  // Prometheus é exportador de MÉTRICAS (metricReaders). Traces vão ao
  // collector OTLP apenas quando OTEL_EXPORTER_OTLP_TRACES_ENDPOINT (ou
  // OTEL_EXPORTER_OTLP_ENDPOINT) está definido.
  metricReaders: [prometheusExporter],
  ...(traceExporter ? { traceExporter } : {}),
  instrumentations: [
    getNodeAutoInstrumentations({
      '@opentelemetry/instrumentation-http': {
        requestHook: (span, request) => {
          const ua = 'headers' in request
            ? request.headers?.['user-agent']
            : request.getHeader('user-agent');
          span.setAttribute('http.user_agent', (Array.isArray(ua) ? ua[0] : ua) || 'unknown');
        },
      },
      '@opentelemetry/instrumentation-fs': {},
    }),
  ],
});

// Inicializar OpenTelemetry — `start()` é síncrono (void) no sdk-node atual.
let otelStarted = false;
try {
  otelSdk.start();
  otelStarted = true;
  console.log('OpenTelemetry initialized successfully');
} catch (error) {
  console.error('Failed to initialize OpenTelemetry', error);
}

if (otelStarted) {
  const shutdownOtel = async () => {
    try {
      await otelSdk.shutdown();
      console.log('OpenTelemetry shutdown completed');
    } catch (err) {
      console.error('Error shutting down OpenTelemetry', err);
    }
    // Sem process.exit aqui: quem encerra o processo é o cli.ts (fecha o
    // Fastify antes). Dois handlers com exit disputariam a corrida.
  };

  // Graceful shutdown
  process.on('SIGTERM', shutdownOtel);
  process.on('SIGINT', shutdownOtel);
}

export default otelSdk;