export type ServiceState = 'up' | 'down';

export interface HealthStatus {
  status: 'ok' | 'degraded';
  db: ServiceState;
  storage: ServiceState;
  uptimeSec: number;
}
