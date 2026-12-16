import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../infrastructure/database/prisma.service';
import { RiskEngineService } from './risk-engine.service';

describe('RiskEngineService', () => {
  const configValues: Record<string, string> = {
    'risk.maxTransactionAmount': '100000',
    'risk.maxDailyTransactionAmount': '250000',
    'risk.maxWithdrawalAmount': '50000',
    'risk.maxDailyWithdrawalAmount': '100000',
    'risk.maxDepositAmount': '1000000',
    'risk.maxDailyDepositAmount': '5000000',
  };

  const createService = (overrides?: {
    findMany?: jest.Mock;
    transactionAggregate?: jest.Mock;
    withdrawalAggregate?: jest.Mock;
    depositAggregate?: jest.Mock;
  }) => {
    const prisma = {
      riskLimit: {
        findMany: overrides?.findMany ?? jest.fn().mockResolvedValue([]),
      },
      transaction: {
        aggregate:
          overrides?.transactionAggregate ??
          jest.fn().mockResolvedValue({ _sum: { amount: null } }),
      },
      withdrawal: {
        aggregate:
          overrides?.withdrawalAggregate ?? jest.fn().mockResolvedValue({ _sum: { amount: null } }),
      },
      deposit: {
        aggregate:
          overrides?.depositAggregate ?? jest.fn().mockResolvedValue({ _sum: { amount: null } }),
      },
    } as unknown as PrismaService;
    const configService = {
      getOrThrow: jest.fn((key: string) => configValues[key]),
    } as unknown as ConfigService;

    return { service: new RiskEngineService(prisma, configService), prisma };
  };

  it('allows transactions within default environment limits', async () => {
    const { service, prisma } = createService();

    const decision = await service.evaluateTransaction('user-1', new Prisma.Decimal('50'));

    expect(decision.allowed).toBe(true);
    expect(decision.decision).toBe('ALLOW');
    expect(decision.reasons).toEqual([]);
    expect(decision.checks).toHaveLength(2);
    expect(decision.checks.every((check) => check.passed)).toBe(true);
    expect(prisma.riskLimit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          enabled: true,
          OR: [{ scope: 'GLOBAL' }, { scope: 'USER', scopeId: 'user-1' }],
        }),
      }),
    );
  });

  it('denies transactions above the per-action environment ceiling', async () => {
    const { service } = createService();

    const decision = await service.evaluateTransaction('user-1', new Prisma.Decimal('100000.01'));

    expect(decision.allowed).toBe(false);
    expect(decision.decision).toBe('DENY');
    expect(decision.reasons).toEqual([
      'TRANSACTION amount 100000.01 exceeds MAX_TRANSACTION_AMOUNT limit 100000',
    ]);
  });

  it('tightens limits with enabled database limits regardless of scope', async () => {
    const findMany = jest.fn().mockResolvedValue([
      {
        scope: 'GLOBAL',
        scopeId: null,
        metric: 'MAX_WITHDRAWAL_AMOUNT',
        threshold: new Prisma.Decimal('100'),
      },
      {
        scope: 'USER',
        scopeId: 'user-1',
        metric: 'MAX_WITHDRAWAL_AMOUNT',
        threshold: new Prisma.Decimal('75'),
      },
    ]);
    const { service } = createService({ findMany });

    const decision = await service.evaluateWithdrawal('user-1', new Prisma.Decimal('80'));

    expect(decision.allowed).toBe(false);
    expect(decision.reasons[0]).toContain('exceeds MAX_WITHDRAWAL_AMOUNT limit 75');
    const check = decision.checks.find((item) => item.metric === 'MAX_WITHDRAWAL_AMOUNT');
    expect(check?.effectiveLimit).toBe('75');
    expect(check?.sources.map((source) => source.scope)).toEqual(['ENV', 'GLOBAL', 'USER']);
  });

  it('includes same-day committed volume in daily limit evaluation', async () => {
    const withdrawalAggregate = jest
      .fn()
      .mockResolvedValue({ _sum: { amount: new Prisma.Decimal('99990') } });
    const { service } = createService({ withdrawalAggregate });

    const decision = await service.evaluateWithdrawal('user-1', new Prisma.Decimal('20'));

    expect(decision.allowed).toBe(false);
    expect(decision.reasons).toEqual([
      'Daily withdrawal amount 100010 exceeds MAX_DAILY_WITHDRAWAL_AMOUNT limit 100000',
    ]);
    expect(withdrawalAggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-1',
          status: { in: ['AUTHORIZED', 'SUBMITTED', 'CONFIRMED'] },
        }),
      }),
    );
  });

  it('counts pending and submitted deposits toward daily deposit limits', async () => {
    const depositAggregate = jest
      .fn()
      .mockResolvedValue({ _sum: { amount: new Prisma.Decimal('4999999') } });
    const { service } = createService({ depositAggregate });

    const decision = await service.evaluateDeposit('user-1', new Prisma.Decimal('2'));

    expect(decision.allowed).toBe(false);
    expect(decision.reasons[0]).toContain('MAX_DAILY_DEPOSIT_AMOUNT');
    expect(depositAggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: ['PENDING', 'SUBMITTED', 'CONFIRMED'] },
        }),
      }),
    );
  });
});
