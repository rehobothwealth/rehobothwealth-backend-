import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { RedisService } from '../../infrastructure/redis/redis.service';

export interface DependencyCheck {
  status: 'up' | 'down';
  latencyMs: number;
  message?: string;
}

export interface HealthResult {
  status: 'ok' | 'error';
  timestamp: string;
  info: {
    name: string;
    version: string;
    environment: string;
    uptimeSeconds: number;
  };
  checks: {
    app: { status: 'up' };
    database: DependencyCheck;
    redis: DependencyCheck;
  };
}

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redisService: RedisService,
    private readonly configService: ConfigService,
  ) {}

  async check(): Promise<HealthResult> {
    const [database, redis] = await Promise.all([this.checkDatabase(), this.checkRedis()]);
    const healthy = database.status === 'up' && redis.status === 'up';

    return {
      status: healthy ? 'ok' : 'error',
      timestamp: new Date().toISOString(),
      info: {
        name: this.configService.getOrThrow<string>('app.name'),
        version: process.env.npm_package_version ?? '0.1.0',
        environment: this.configService.getOrThrow<string>('app.nodeEnv'),
        uptimeSeconds: Math.round(process.uptime()),
      },
      checks: {
        app: { status: 'up' },
        database,
        redis,
      },
    };
  }

  private async checkDatabase(): Promise<DependencyCheck> {
    const startedAt = Date.now();
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return { status: 'up', latencyMs: Date.now() - startedAt };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      this.logger.warn(`Database health check failed: ${message}`);
      return {
        status: 'down',
        latencyMs: Date.now() - startedAt,
        message: 'Database connectivity check failed',
      };
    }
  }

  private async checkRedis(): Promise<DependencyCheck> {
    const startedAt = Date.now();
    try {
      await this.redisService.ping();
      return { status: 'up', latencyMs: Date.now() - startedAt };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error';
      this.logger.warn(`Redis health check failed: ${message}`);
      return {
        status: 'down',
        latencyMs: Date.now() - startedAt,
        message: 'Redis connectivity check failed',
      };
    }
  }
}
