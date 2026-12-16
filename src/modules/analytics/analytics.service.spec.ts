import { NotFoundException } from '@nestjs/common';
import {
  AssetType,
  Prisma,
  TransactionStatus,
  TransactionType,
  TransferStatus,
  VaultStatus,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AnalyticsService } from './analytics.service';

describe('AnalyticsService', () => {
  const assetA = {
    id: 'asset-a',
    symbol: 'AAA',
    name: 'Asset A',
    assetType: AssetType.STELLAR_CREDIT,
    network: 'testnet',
    decimals: 7,
  };
  const assetB = {
    id: 'asset-b',
    symbol: 'BBB',
    name: 'Asset B',
    assetType: AssetType.NATIVE,
    network: 'testnet',
    decimals: 7,
  };

  const createService = (overrides?: {
    depositGroupBy?: jest.Mock;
    withdrawalGroupBy?: jest.Mock;
    transactionGroupBy?: jest.Mock;
    assetFindMany?: jest.Mock;
    portfolioFindFirst?: jest.Mock;
    vaultFindMany?: jest.Mock;
  }) => {
    const prisma = {
      deposit: {
        groupBy: overrides?.depositGroupBy ?? jest.fn().mockResolvedValue([]),
      },
      withdrawal: {
        groupBy: overrides?.withdrawalGroupBy ?? jest.fn().mockResolvedValue([]),
      },
      transaction: {
        groupBy: overrides?.transactionGroupBy ?? jest.fn().mockResolvedValue([]),
      },
      asset: {
        findMany: overrides?.assetFindMany ?? jest.fn().mockResolvedValue([]),
      },
      portfolio: {
        findFirst: overrides?.portfolioFindFirst ?? jest.fn().mockResolvedValue(null),
      },
      vault: {
        findMany: overrides?.vaultFindMany ?? jest.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;

    return { service: new AnalyticsService(prisma), prisma };
  };

  it('aggregates user lifecycle counts and confirmed net units per asset', async () => {
    const depositGroupBy = jest.fn().mockResolvedValue([
      {
        assetId: 'asset-a',
        status: TransferStatus.CONFIRMED,
        _count: { _all: 2 },
        _sum: { amount: new Prisma.Decimal('10') },
      },
      {
        assetId: 'asset-a',
        status: TransferStatus.PENDING,
        _count: { _all: 1 },
        _sum: { amount: new Prisma.Decimal('5') },
      },
      {
        assetId: 'asset-b',
        status: TransferStatus.CONFIRMED,
        _count: { _all: 1 },
        _sum: { amount: new Prisma.Decimal('2') },
      },
    ]);
    const withdrawalGroupBy = jest.fn().mockResolvedValue([
      {
        assetId: 'asset-a',
        status: TransferStatus.CONFIRMED,
        _count: { _all: 1 },
        _sum: { amount: new Prisma.Decimal('3') },
      },
    ]);
    const transactionGroupBy = jest.fn().mockResolvedValue([
      { type: TransactionType.TRANSFER, status: TransactionStatus.CONFIRMED, _count: { _all: 1 } },
      { type: TransactionType.FEE, status: TransactionStatus.PENDING, _count: { _all: 2 } },
    ]);
    const assetFindMany = jest.fn().mockResolvedValue([assetA, assetB]);
    const { service, prisma } = createService({
      depositGroupBy,
      withdrawalGroupBy,
      transactionGroupBy,
      assetFindMany,
    });

    const result = await service.getOverview('user-1');

    expect(prisma.deposit.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1' } }),
    );
    expect(prisma.withdrawal.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'user-1' } }),
    );
    expect(result.lifecycle.deposits.total).toBe(4);
    expect(result.lifecycle.deposits.byStatus).toMatchObject({
      CONFIRMED: 3,
      PENDING: 1,
      SUBMITTED: 0,
      CANCELLED: 0,
    });
    expect(result.lifecycle.withdrawals.total).toBe(1);
    expect(result.lifecycle.withdrawals.byStatus.CONFIRMED).toBe(1);
    expect(result.lifecycle.transactions).toEqual({
      total: 3,
      byStatus: expect.objectContaining({
        PENDING: 2,
        CONFIRMED: 1,
        AUTHORIZED: 0,
      }),
      byType: expect.objectContaining({
        TRANSFER: 1,
        FEE: 2,
        DEPOSIT: 0,
      }),
    });
    expect(result.confirmedNetUnits).toEqual([
      {
        assetId: 'asset-a',
        symbol: 'AAA',
        name: 'Asset A',
        assetType: AssetType.STELLAR_CREDIT,
        network: 'testnet',
        decimals: 7,
        confirmedDeposits: '10',
        confirmedWithdrawals: '3',
        netUnits: '7',
      },
      {
        assetId: 'asset-b',
        symbol: 'BBB',
        name: 'Asset B',
        assetType: AssetType.NATIVE,
        network: 'testnet',
        decimals: 7,
        confirmedDeposits: '2',
        confirmedWithdrawals: '0',
        netUnits: '2',
      },
    ]);
    expect(result).not.toHaveProperty('valuation');
    expect(result.limitations).toEqual(
      expect.arrayContaining([expect.stringContaining('No market prices')]),
    );
  });

  it('scopes portfolio analytics to owned vault-linked transfers', async () => {
    const portfolio = {
      id: 'portfolio-1',
      userId: 'user-1',
      name: 'Retirement',
      description: null,
      baseCurrency: 'USD',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
    };
    const portfolioFindFirst = jest.fn().mockResolvedValue(portfolio);
    const vaultFindMany = jest.fn().mockResolvedValue([
      { id: 'vault-1', status: VaultStatus.ACTIVE, strategyId: 'strategy-1' },
      { id: 'vault-2', status: VaultStatus.PAUSED, strategyId: 'strategy-1' },
    ]);
    const depositGroupBy = jest.fn().mockResolvedValue([
      {
        assetId: 'asset-a',
        status: TransferStatus.CONFIRMED,
        _count: { _all: 1 },
        _sum: { amount: new Prisma.Decimal('15') },
      },
    ]);
    const withdrawalGroupBy = jest.fn().mockResolvedValue([
      {
        assetId: 'asset-a',
        status: TransferStatus.CONFIRMED,
        _count: { _all: 1 },
        _sum: { amount: new Prisma.Decimal('4') },
      },
    ]);
    const assetFindMany = jest.fn().mockResolvedValue([assetA]);
    const { service } = createService({
      portfolioFindFirst,
      vaultFindMany,
      depositGroupBy,
      withdrawalGroupBy,
      assetFindMany,
    });

    const result = await service.getPortfolioSummary('user-1', 'portfolio-1');

    expect(portfolioFindFirst).toHaveBeenCalledWith({
      where: { id: 'portfolio-1', userId: 'user-1' },
    });
    expect(depositGroupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', vaultId: { in: ['vault-1', 'vault-2'] } },
      }),
    );
    expect(withdrawalGroupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'user-1', vaultId: { in: ['vault-1', 'vault-2'] } },
      }),
    );
    expect(result.portfolio).toEqual(portfolio);
    expect(result.vaults).toEqual({
      total: 2,
      byStatus: {
        ACTIVE: 1,
        PAUSED: 1,
        CLOSED: 0,
      },
      linkedStrategyCount: 1,
    });
    expect(result.confirmedNetUnits).toEqual([
      expect.objectContaining({
        assetId: 'asset-a',
        confirmedDeposits: '15',
        confirmedWithdrawals: '4',
        netUnits: '11',
      }),
    ]);
    expect(result.lifecycle.deposits.total).toBe(1);
    expect(result.lifecycle.withdrawals.total).toBe(1);
  });

  it('rejects portfolios not owned by the authenticated user', async () => {
    const portfolioFindFirst = jest.fn().mockResolvedValue(null);
    const vaultFindMany = jest.fn();
    const { service } = createService({ portfolioFindFirst, vaultFindMany });

    await expect(service.getPortfolioSummary('user-1', 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(vaultFindMany).not.toHaveBeenCalled();
  });
});
