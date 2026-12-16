import { registerAs } from '@nestjs/config';

export const workersConfig = registerAs('workers', () => ({
  reconciliationMaxAttempts: Number.parseInt(process.env.RECONCILIATION_MAX_ATTEMPTS ?? '5', 10),
  reconciliationBackoffMs: Number.parseInt(process.env.RECONCILIATION_BACKOFF_MS ?? '5000', 10),
  notificationMaxAttempts: Number.parseInt(process.env.NOTIFICATION_MAX_ATTEMPTS ?? '3', 10),
  notificationBackoffMs: Number.parseInt(process.env.NOTIFICATION_BACKOFF_MS ?? '1000', 10),
}));
