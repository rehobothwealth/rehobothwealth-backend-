import { aiConfig } from './ai.config';
import { appConfig, authConfig } from './configuration';
import { databaseConfig } from './database.config';
import { redisConfig } from './redis.config';
import { riskConfig } from './risk.config';
import { stellarConfig } from './stellar.config';
import { workersConfig } from './workers.config';

export const configLoaders = [
  appConfig,
  authConfig,
  databaseConfig,
  redisConfig,
  stellarConfig,
  aiConfig,
  riskConfig,
  workersConfig,
];

export {
  appConfig,
  authConfig,
  aiConfig,
  databaseConfig,
  redisConfig,
  riskConfig,
  stellarConfig,
  workersConfig,
};
