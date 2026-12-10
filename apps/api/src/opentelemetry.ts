import { diag, DiagConsoleLogger, DiagLogLevel } from '@opentelemetry/api';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { PrometheusExporter } from '@opentelemetry/exporter-prometheus';
import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { SemanticResourceAttributes } from '@opentelemetry/semantic-conventions';

// Configurar logging de diagnóstico
diag.setLogger(new DiagConsoleLogger(), DiagLogLevel.ERROR);

const serviceName = process.env.OTEL_SERVICE_NAME || 'airsoft-api';
const serviceVersion = process.env.OTEL_SERVICE_VERSION || '1.0.0';

const prometheusExporter = new PrometheusExporter({
  port: 9090,
  endpoint: '/metrics',
  // Sem `preventServerStart`, o servidor HTTP do exporter sobe no construtor.
});

export const otelSdk = new NodeSDK({
  resource: resourceFromAttributes({
    [SemanticResourceAttributes.SERVICE_NAME]: serviceName,
    [SemanticResourceAttributes.SERVICE_VERSION]: serviceVersion,
    [SemanticResourceAttributes.SERVICE_NAMESPACE]: 'airsoft-americana',
  }),
  // Prometheus é exportador de MÉTRICAS — como traceExporter ele nem é aceito
  // pelos tipos atuais; traces ficam no provider padrão (sem exporter).
  metricReaders: [prometheusExporter],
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
    } finally {
      process.exit(0);
    }
  };

  // Graceful shutdown
  process.on('SIGTERM', shutdownOtel);
  process.on('SIGINT', shutdownOtel);
}

export default otelSdk;