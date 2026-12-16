import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { HealthService } from './health.service';

describe('HealthService', () => {
  const configValues: Record<string, unknown> = {
    'app.name': 'RehobothWealth API',
    'app.nodeEnv': 'test',
  };
  const configService = {
    getOrThrow: jest.fn((key: string) => configValues[key]),
  } as unknown as ConfigService;

  let prisma: { $queryRaw: jest.Mock };
  let redis: { ping: jest.Mock };
  let service: HealthService;

  beforeEach(() => {
    prisma = { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) };
    redis = { ping: jest.fn().mockResolvedValue('PONG') };
    service = new HealthService(
      prisma as unknown as PrismaService,
      redis as unknown as RedisService,
      configService,
    );
  });

  it('returns ok when database and redis are reachable', async () => {
    const result = await service.check();

    expect(result.status).toBe('ok');
    expect(result.checks.app.status).toBe('up');
    expect(result.checks.database.status).toBe('up');
    expect(result.checks.redis.status).toBe('up');
    expect(result.info.name).toBe('RehobothWealth API');
  });

  it('returns error when redis is unreachable', async () => {
    redis.ping.mockRejectedValueOnce(new Error('connection refused'));

    const result = await service.check();

    expect(result.status).toBe('error');
    expect(result.checks.redis.status).toBe('down');
    expect(result.checks.redis.message).toBe('Redis connectivity check failed');
    expect(result.checks.database.status).toBe('up');
  });

  it('returns error when the database is unreachable', async () => {
    prisma.$queryRaw.mockRejectedValueOnce(new Error('database offline'));

    const result = await service.check();

    expect(result.status).toBe('error');
    expect(result.checks.database.status).toBe('down');
    expect(result.checks.database.message).toBe('Database connectivity check failed');
    expect(result.checks.redis.status).toBe('up');
  });
});
