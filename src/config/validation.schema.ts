import * as Joi from 'joi';

const positiveDecimal = Joi.string()
  .pattern(/^(?:0|[1-9]\d{0,17})(?:\.\d{1,10})?$/)
  .custom((value: string, helpers) =>
    /^0+(?:\.0+)?$/.test(value) ? helpers.error('any.invalid') : value,
  )
  .messages({
    'string.pattern.base': '{{#label}} must be a positive decimal with up to 10 fractional digits',
    'any.invalid': '{{#label}} must be greater than zero',
  });

export const validationSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(3000),
  APP_NAME: Joi.string().min(1).default('RehobothWealth API'),
  LOG_LEVEL: Joi.string()
    .valid('error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly')
    .default('info'),
  CORS_ORIGINS: Joi.string().allow('').default(''),
  SWAGGER_ENABLED: Joi.boolean().default(true),

  DATABASE_URL: Joi.string()
    .pattern(/^postgres(ql)?:\/\//)
    .required(),

  REDIS_HOST: Joi.string().min(1).default('localhost'),
  REDIS_PORT: Joi.number().port().default(6379),
  REDIS_PASSWORD: Joi.string().allow('').optional(),
  REDIS_DB: Joi.number().integer().min(0).default(0),

  JWT_SECRET: Joi.string().min(32).required(),
  JWT_EXPIRES_IN: Joi.string()
    .pattern(/^\d+[smhd]?$/)
    .default('1h'),
  WALLET_CHALLENGE_TTL_SECONDS: Joi.number().integer().min(60).max(3600).default(300),

  STELLAR_NETWORK: Joi.string().valid('testnet', 'mainnet', 'futurenet').default('testnet'),
  STELLAR_HORIZON_URL: Joi.string()
    .uri({ scheme: ['https', 'http'] })
    .required(),
  STELLAR_NETWORK_PASSPHRASE: Joi.string().min(1).required(),
  STELLAR_SOROBAN_RPC_URL: Joi.string()
    .uri({ scheme: ['https', 'http'] })
    .allow('')
    .optional(),

  AI_ENABLED: Joi.boolean().default(false),
  AI_PROVIDER: Joi.string().valid('none', 'openai', 'anthropic').default('none'),
  AI_API_KEY: Joi.string().allow('').optional(),
  AI_MODEL: Joi.string().allow('').optional(),
  AI_BASE_URL: Joi.string()
    .uri({ scheme: ['https', 'http'] })
    .allow('')
    .optional(),

  RISK_MAX_TRANSACTION_AMOUNT: positiveDecimal.default('100000'),
  RISK_MAX_DAILY_TRANSACTION_AMOUNT: positiveDecimal.default('250000'),
  RISK_MAX_WITHDRAWAL_AMOUNT: positiveDecimal.default('50000'),
  RISK_MAX_DAILY_WITHDRAWAL_AMOUNT: positiveDecimal.default('100000'),
  RISK_MAX_DEPOSIT_AMOUNT: positiveDecimal.default('1000000'),
  RISK_MAX_DAILY_DEPOSIT_AMOUNT: positiveDecimal.default('5000000'),

  RECONCILIATION_MAX_ATTEMPTS: Joi.number().integer().min(1).max(20).default(5),
  RECONCILIATION_BACKOFF_MS: Joi.number().integer().min(100).max(3600000).default(5000),
  NOTIFICATION_MAX_ATTEMPTS: Joi.number().integer().min(1).max(10).default(3),
  NOTIFICATION_BACKOFF_MS: Joi.number().integer().min(100).max(3600000).default(1000),

  SEED_ADMIN_EMAIL: Joi.string().email().optional(),
  SEED_ADMIN_PASSWORD: Joi.string().min(12).optional(),
}).unknown(true);
