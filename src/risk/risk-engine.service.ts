import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../infrastructure/database/prisma.service';
import {
  RiskCheck,
  RiskDecision,
  RiskEvaluationKind,
  RiskLimitScope,
  RiskLimitSource,
  RiskMetric,
} from './risk.constants';

interface MetricDefinition {
  metric: RiskMetric;
  window: 'PER_ACTION' | 'DAILY';
  configKey: string;
}

const KIND_METRICS: Record<RiskEvaluationKind, MetricDefinition[]> = {
  TRANSACTION: [
    {
      metric: RiskMetric.MAX_TRANSACTION_AMOUNT,
      window: 'PER_ACTION',
      configKey: 'risk.maxTransactionAmount',
    },
    {
      metric: RiskMetric.MAX_DAILY_TRANSACTION_AMOUNT,
      window: 'DAILY',
      configKey: 'risk.maxDailyTransactionAmount',
    },
  ],
  WITHDRAWAL: [
    {
      metric: RiskMetric.MAX_WITHDRAWAL_AMOUNT,
      window: 'PER_ACTION',
      configKey: 'risk.maxWithdrawalAmount',
    },
    {
      metric: RiskMetric.MAX_DAILY_WITHDRAWAL_AMOUNT,
      window: 'DAILY',
      configKey: 'risk.maxDailyWithdrawalAmount',
    },
  ],
  DEPOSIT: [
    {
      metric: RiskMetric.MAX_DEPOSIT_AMOUNT,
      window: 'PER_ACTION',
      configKey: 'risk.maxDepositAmount',
    },
    {
      metric: RiskMetric.MAX_DAILY_DEPOSIT_AMOUNT,
      window: 'DAILY',
      configKey: 'risk.maxDailyDepositAmount',
    },
  ],
};

export type RiskPrismaClient = Pick<
  Prisma.TransactionClient,
  'riskLimit' | 'transaction' | 'withdrawal' | 'deposit'
>;

@Injectable()
export class RiskEngineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  evaluateTransaction(
    userId: string,
    amount: Prisma.Decimal,
    client: RiskPrismaClient = this.prisma,
  ): Promise<RiskDecision> {
    return this.evaluate('TRANSACTION', userId, amount, client);
  }

  evaluateWithdrawal(
    userId: string,
    amount: Prisma.Decimal,
    client: RiskPrismaClient = this.prisma,
  ): Promise<RiskDecision> {
    return this.evaluate('WITHDRAWAL', userId, amount, client);
  }

  evaluateDeposit(
    userId: string,
    amount: Prisma.Decimal,
    client: RiskPrismaClient = this.prisma,
  ): Promise<RiskDecision> {
    return this.evaluate('DEPOSIT', userId, amount, client);
  }

  private async evaluate(
    kind: RiskEvaluationKind,
    userId: string,
    amount: Prisma.Decimal,
    client: RiskPrismaClient,
  ): Promise<RiskDecision> {
    const definitions = KIND_METRICS[kind];
    const metrics = definitions.map((definition) => definition.metric);
    const limits = await client.riskLimit.findMany({
      where: {
        enabled: true,
        metric: { in: metrics },
        OR: [{ scope: RiskLimitScope.GLOBAL }, { scope: RiskLimitScope.USER, scopeId: userId }],
      },
    });

    const dailyTotal = await this.getDailyTotal(kind, userId, client);
    const checks: RiskCheck[] = [];

    for (const definition of definitions) {
      const observed = definition.window === 'DAILY' ? dailyTotal.add(amount) : amount;
      const sources = this.collectSources(definition, limits);
      const effectiveLimit = sources
        .map((source) => new Prisma.Decimal(source.threshold))
        .reduce((lowest, threshold) => (threshold.lt(lowest) ? threshold : lowest));
      const passed = observed.lte(effectiveLimit);

      checks.push({
        metric: definition.metric,
        window: definition.window,
        observed: observed.toString(),
        effectiveLimit: effectiveLimit.toString(),
        passed,
        sources,
      });
    }

    const reasons = checks
      .filter((check) => !check.passed)
      .map((check) => {
        const subject =
          check.window === 'DAILY' ? `Daily ${kind.toLowerCase()} amount` : `${kind} amount`;
        return `${subject} ${check.observed} exceeds ${check.metric} limit ${check.effectiveLimit}`;
      });

    const allowed = reasons.length === 0;

    return {
      decision: allowed ? 'ALLOW' : 'DENY',
      allowed,
      reasons,
      checks,
      evaluatedAt: new Date().toISOString(),
    };
  }

  private collectSources(
    definition: MetricDefinition,
    limits: Array<{
      scope: string;
      scopeId: string | null;
      metric: string;
      threshold: Prisma.Decimal;
    }>,
  ): RiskLimitSource[] {
    const sources: RiskLimitSource[] = [
      {
        scope: 'ENV',
        scopeId: null,
        threshold: this.configService.getOrThrow<string>(definition.configKey),
      },
    ];

    for (const limit of limits) {
      if (limit.metric !== definition.metric) {
        continue;
      }
      sources.push({
        scope: limit.scope as RiskLimitScope,
        scopeId: limit.scopeId,
        threshold: limit.threshold.toString(),
      });
    }

    return sources;
  }

  private async getDailyTotal(
    kind: RiskEvaluationKind,
    userId: string,
    client: RiskPrismaClient,
  ): Promise<Prisma.Decimal> {
    const now = new Date();
    const startOfDay = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );

    if (kind === 'TRANSACTION') {
      const aggregate = await client.transaction.aggregate({
        where: {
          userId,
          authorizedAt: { gte: startOfDay },
          status: {
            in: ['AUTHORIZED', 'SUBMITTED', 'CONFIRMED'],
          },
        },
        _sum: { amount: true },
      });
      return new Prisma.Decimal(aggregate._sum.amount ?? 0);
    }

    if (kind === 'WITHDRAWAL') {
      const aggregate = await client.withdrawal.aggregate({
        where: {
          userId,
          authorizedAt: { gte: startOfDay },
          status: {
            in: ['AUTHORIZED', 'SUBMITTED', 'CONFIRMED'],
          },
        },
        _sum: { amount: true },
      });
      return new Prisma.Decimal(aggregate._sum.amount ?? 0);
    }

    const aggregate = await client.deposit.aggregate({
      where: {
        userId,
        createdAt: { gte: startOfDay },
        status: {
          in: ['PENDING', 'SUBMITTED', 'CONFIRMED'],
        },
      },
      _sum: { amount: true },
    });
    return new Prisma.Decimal(aggregate._sum.amount ?? 0);
  }
}
