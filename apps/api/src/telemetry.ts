import { useAzureMonitor } from '@azure/monitor-opentelemetry';

// Preloaded with `node --import` so instrumentation is active before express, http and pg load.
// The connection string is read from APPLICATIONINSIGHTS_CONNECTION_STRING; without it (local dev) telemetry is off.
if (process.env.APPLICATIONINSIGHTS_CONNECTION_STRING) {
  useAzureMonitor();
}
