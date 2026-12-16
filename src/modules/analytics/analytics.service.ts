import { Injectable, NotFoundException } from '@nestjs/common';
import {
  Prisma,
  TransactionStatus,
  TransactionType,
  TransferStatus,
  VaultStatus,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

type TransferGroup = {
  assetId: string | null;
  status: TransferStatus;
  _count: { _all: number };
  _sum: { amount: Prisma.Decimal | null };
};

type BalanceAccumulator = {
  assetId: string | null;
  confirmedDeposits: Prisma.Decimal;
  confirmedWithdrawals: Prisma.Decimal;
};

const OVERVIEW_LIMITATIONS = [
  'Confirmed net units aggregate CONFIRMED deposits minus CONFIRMED withdrawals in native asset units.',
  'No market prices, FX rates, or performance returns are applied; no fiat valuation is reported.',
  'Transaction lifecycle counts are reported separately because transaction intents are not linked to a portfolio or vault.',
];

const PORTFOLIO_LIMITATIONS = [
  'Confirmed net units include only deposits and withdrawals linked to vaults in this portfolio.',
  'No market prices, FX rates, or performance returns are applied; no fiat valuation is reported.',
  'Transaction intents are not linked to portfolios or vaults and are excluded from portfolio analytics.',
];

@Injectable()
export class AnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview(userId: string) {
    const [transfers, transactionGroups] = await Promise.all([
      this.loadTransferSummary(userId),
      this.prisma.transaction.groupBy({
        by: ['type', 'status'],
        where: { userId },
        _count: { _all: true },
      }),
    ]);

    const transactionStatusCounts = zeroCounts(Object.values(TransactionStatus));
    const transactionTypeCounts = zeroCounts(Object.values(TransactionType));
    let transactionTotal = 0;

    for (const group of transactionGroups) {
      const count = group._count._all;
      transactionTotal += count;
      transactionStatusCounts[group.status] = (transactionStatusCounts[group.status] ?? 0) + count;
      transactionTypeCounts[group.type] = (transactionTypeCounts[group.type] ?? 0) + count;
    }

    return {
      generatedAt: new Date().toISOString(),
      scope: 'USER',
      lifecycle: {
        deposits: transfers.deposits,
        withdrawals: transfers.withdrawals,
        transactions: {
          total: transactionTotal,
          byStatus: transactionStatusCounts,
          byType: transactionTypeCounts,
        },
      },
      confirmedNetUnits: await this.loadConfirmedNetUnits(transfers.balances),
      limitations: OVERVIEW_LIMITATIONS,
    };
  }

  async getPortfolioSummary(userId: string, portfolioId: string) {
    const portfolio = await this.prisma.portfolio.findFirst({
      where: { id: portfolioId, userId },
    });
    if (!portfolio) {
      throw new NotFoundException('Portfolio not found');
    }

    const vaults = await this.prisma.vault.findMany({
      where: { portfolioId, userId },
      select: { id: true, status: true, strategyId: true },
    });
    const vaultIds = vaults.map((vault) => vault.id);
    const vaultStatusCounts = zeroCounts(Object.values(VaultStatus));
    for (const vault of vaults) {
      vaultStatusCounts[vault.status] = (vaultStatusCounts[vault.status] ?? 0) + 1;
    }
    const linkedStrategyCount = new Set(
      vaults.map((vault) => vault.strategyId).filter((id): id is string => id !== null),
    ).size;

    const transfers = await this.loadTransferSummary(userId, vaultIds);

    return {
      generatedAt: new Date().toISOString(),
      portfolio,
      vaults: {
        total: vaults.length,
        byStatus: vaultStatusCounts,
        linkedStrategyCount,
      },
      lifecycle: {
        deposits: transfers.deposits,
        withdrawals: transfers.withdrawals,
      },
      confirmedNetUnits: await this.loadConfirmedNetUnits(transfers.balances),
      limitations: PORTFOLIO_LIMITATIONS,
    };
  }

  private async loadTransferSummary(userId: string, vaultIds?: string[]) {
    const depositScope: Prisma.DepositWhereInput = {
      userId,
      ...(vaultIds !== undefined ? { vaultId: { in: vaultIds } } : {}),
    };
    const withdrawalScope: Prisma.WithdrawalWhereInput = {
      userId,
      ...(vaultIds !== undefined ? { vaultId: { in: vaultIds } } : {}),
    };

    const [depositGroups, withdrawalGroups] = await Promise.all([
      this.prisma.deposit.groupBy({
        by: ['assetId', 'status'],
        where: depositScope,
        _count: { _all: true },
        _sum: { amount: true },
      }),
      this.prisma.withdrawal.groupBy({
        by: ['assetId', 'status'],
        where: withdrawalScope,
        _count: { _all: true },
        _sum: { amount: true },
      }),
    ]);

    const balances = new Map<string, BalanceAccumulator>();
    const ensureBalance = (assetId: string | null): BalanceAccumulator => {
      const key = assetId ?? '__uncataloged__';
      let entry = balances.get(key);
      if (!entry) {
        entry = {
          assetId,
          confirmedDeposits: new Prisma.Decimal(0),
          confirmedWithdrawals: new Prisma.Decimal(0),
        };
        balances.set(key, entry);
      }
      return entry;
    };

    const depositStatusCounts = zeroCounts(Object.values(TransferStatus));
    let depositTotal = 0;
    for (const group of depositGroups as TransferGroup[]) {
      const count = group._count._all;
      depositTotal += count;
      depositStatusCounts[group.status] = (depositStatusCounts[group.status] ?? 0) + count;
      if (group.status === TransferStatus.CONFIRMED && group._sum.amount !== null) {
        const entry = ensureBalance(group.assetId);
        entry.confirmedDeposits = entry.confirmedDeposits.plus(group._sum.amount);
      }
    }

    const withdrawalStatusCounts = zeroCounts(Object.values(TransferStatus));
    let withdrawalTotal = 0;
    for (const group of withdrawalGroups as TransferGroup[]) {
      const count = group._count._all;
      withdrawalTotal += count;
      withdrawalStatusCounts[group.status] = (withdrawalStatusCounts[group.status] ?? 0) + count;
      if (group.status === TransferStatus.CONFIRMED && group._sum.amount !== null) {
        const entry = ensureBalance(group.assetId);
        entry.confirmedWithdrawals = entry.confirmedWithdrawals.plus(group._sum.amount);
      }
    }

    return {
      deposits: { total: depositTotal, byStatus: depositStatusCounts },
      withdrawals: { total: withdrawalTotal, byStatus: withdrawalStatusCounts },
      balances: Array.from(balances.values()),
    };
  }

  private async loadConfirmedNetUnits(balances: BalanceAccumulator[]) {
    const assetIds = Array.from(
      new Set(balances.map((balance) => balance.assetId).filter((id): id is string => id !== null)),
    );
    const assets =
      assetIds.length > 0
        ? await this.prisma.asset.findMany({
            where: { id: { in: assetIds } },
            select: {
              id: true,
              symbol: true,
              name: true,
              assetType: true,
              network: true,
              decimals: true,
            },
          })
        : [];
    const assetsById = new Map(assets.map((asset) => [asset.id, asset]));

    return balances
      .map((balance) => {
        const asset = balance.assetId ? assetsById.get(balance.assetId) : undefined;
        return {
          assetId: balance.assetId,
          symbol: asset?.symbol ?? 'UNKNOWN',
          name: asset?.name ?? 'Unknown asset',
          assetType: asset?.assetType ?? null,
          network: asset?.network ?? null,
          decimals: asset?.decimals ?? null,
          confirmedDeposits: formatDecimal(balance.confirmedDeposits),
          confirmedWithdrawals: formatDecimal(balance.confirmedWithdrawals),
          netUnits: formatDecimal(balance.confirmedDeposits.minus(balance.confirmedWithdrawals)),
        };
      })
      .sort((left, right) => {
        const symbolOrder = left.symbol.localeCompare(right.symbol);
        if (symbolOrder !== 0) {
          return symbolOrder;
        }
        return (left.assetId ?? '').localeCompare(right.assetId ?? '');
      });
  }
}

function zeroCounts(keys: readonly string[]): Record<string, number> {
  return keys.reduce<Record<string, number>>((counts, key) => {
    counts[key] = 0;
    return counts;
  }, {});
}

function formatDecimal(value: Prisma.Decimal): string {
  return value.toFixed();
}
