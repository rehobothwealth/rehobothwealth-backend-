import { registerAs } from '@nestjs/config';

export const aiConfig = registerAs('ai', () => ({
  enabled: process.env.AI_ENABLED === 'true',
  provider: process.env.AI_PROVIDER ?? 'none',
  apiKey: process.env.AI_API_KEY || undefined,
  model: process.env.AI_MODEL || undefined,
  baseUrl: process.env.AI_BASE_URL || undefined,
}));
