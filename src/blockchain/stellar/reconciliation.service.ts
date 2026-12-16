import { ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  Deposit,
  Prisma,
  Transaction,
  TransactionStatus,
  TransferStatus,
  Withdrawal,
} from '@prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../../modules/audit/audit.service';
import { NotificationsService } from '../../modules/notifications/notifications.service';
import { findMatchingPayment, PaymentExpectation } from './stellar-reconciliation.util';
import { StellarClientService } from './stellar-client.service';

export type ReconciliationResourceType = 'transaction' | 'deposit' | 'withdrawal';
export type ReconciliationOutcome = 'CONFIRMED' | 'FAILED' | 'PENDING' | 'SKIPPED';

export interface ReconciliationResult {
  resourceType: ReconciliationResourceType;
  resourceId: string;
  outcome: ReconciliationOutcome;
  stellarTxHash?: string;
  failureReason?: string | null;
}

type ReconciliationTrigger = 'api' | 'worker';
type DepositWithRelations = Prisma.DepositGetPayload<{
  include: { wallet: true; asset: true };
}>;
type WithdrawalWithRelations = Prisma.WithdrawalGetPayload<{
  include: { wallet: true; asset: true };
}>;

@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stellarClient: StellarClientService,
    private readonly auditService: AuditService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async reconcileTransactionForUser(
    userId: string,
    transactionId: string,
    context?: AuditContext,
  ): Promise<Transaction> {
    const existing = await this.prisma.transaction.findFirst({
      where: { id: transactionId, userId },
    });
    if (!existing) {
      throw new NotFoundException('Transaction not found');
    }
    if (existing.status !== TransactionStatus.SUBMITTED) {
      throw new ConflictException('Only submitted transactions can be reconciled');
    }
    if (!existing.stellarTxHash) {
      throw new ConflictException('Transaction has no Stellar transaction hash');
    }

    await this.processTransaction(existing, 'api', context);
    return this.prisma.transaction.findUniqueOrThrow({ where: { id: transactionId } });
  }

  async reconcileDepositForUser(
    userId: string,
    depositId: string,
    context?: AuditContext,
  ): Promise<Deposit> {
    const existing = await this.prisma.deposit.findFirst({
      where: { id: depositId, userId },
      include: { wallet: true, asset: true },
    });
    if (!existing) {
      throw new NotFoundException('Deposit not found');
    }
    if (existing.status !== TransferStatus.SUBMITTED) {
      throw new ConflictException('Only submitted deposits can be reconciled');
    }
    if (!existing.stellarTxHash) {
      throw new ConflictException('Deposit has no Stellar transaction hash');
    }

    await this.processDeposit(existing, 'api', context);
    return this.prisma.deposit.findUniqueOrThrow({ where: { id: depositId } });
  }

  async reconcileWithdrawalForUser(
    userId: string,
    withdrawalId: string,
    context?: AuditContext,
  ): Promise<Withdrawal> {
    const existing = await this.prisma.withdrawal.findFirst({
      where: { id: withdrawalId, userId },
      include: { wallet: true, asset: true },
    });
    if (!existing) {
      throw new NotFoundException('Withdrawal not found');
    }
    if (existing.status !== TransferStatus.SUBMITTED) {
      throw new ConflictException('Only submitted withdrawals can be reconciled');
    }
    if (!existing.stellarTxHash) {
      throw new ConflictException('Withdrawal has no Stellar transaction hash');
    }

    await this.processWithdrawal(existing, 'api', context);
    return this.prisma.withdrawal.findUniqueOrThrow({ where: { id: withdrawalId } });
  }

  reconcileResource(
    resourceType: ReconciliationResourceType,
    resourceId: string,
  ): Promise<ReconciliationResult> {
    switch (resourceType) {
      case 'transaction':
        return this.reconcileTransactionByWorker(resourceId);
      case 'deposit':
        return this.reconcileDepositByWorker(resourceId);
      case 'withdrawal':
        return this.reconcileWithdrawalByWorker(resourceId);
    }
  }

  private async reconcileTransactionByWorker(transactionId: string): Promise<ReconciliationResult> {
    const existing = await this.prisma.transaction.findUnique({
      where: { id: transactionId },
    });
    if (!existing || existing.status !== TransactionStatus.SUBMITTED || !existing.stellarTxHash) {
      return this.skipped('transaction', transactionId);
    }
    return this.processTransaction(existing, 'worker');
  }

  private async reconcileDepositByWorker(depositId: string): Promise<ReconciliationResult> {
    const existing = await this.prisma.deposit.findUnique({
      where: { id: depositId },
      include: { wallet: true, asset: true },
    });
    if (!existing || existing.status !== TransferStatus.SUBMITTED || !existing.stellarTxHash) {
      return this.skipped('deposit', depositId);
    }
    return this.processDeposit(existing, 'worker');
  }

  private async reconcileWithdrawalByWorker(withdrawalId: string): Promise<ReconciliationResult> {
    const existing = await this.prisma.withdrawal.findUnique({
      where: { id: withdrawalId },
      include: { wallet: true, asset: true },
    });
    if (!existing || existing.status !== TransferStatus.SUBMITTED || !existing.stellarTxHash) {
      return this.skipped('withdrawal', withdrawalId);
    }
    return this.processWithdrawal(existing, 'worker');
  }

  private async processTransaction(
    existing: Transaction,
    trigger: ReconciliationTrigger,
    context?: AuditContext,
  ): Promise<ReconciliationResult> {
    const stellarTxHash = existing.stellarTxHash as string;
    const details = await this.stellarClient.getTransactionWithPayments(stellarTxHash);
    const now = new Date();

    if (!details) {
      const updated = await this.prisma.transaction.updateMany({
        where: {
          id: existing.id,
          userId: existing.userId,
          status: TransactionStatus.SUBMITTED,
        },
        data: { reconciledAt: now },
      });
      if (updated.count !== 1) {
        return this.skipped('transaction', existing.id);
      }
      await this.auditService.record({
        userId: existing.userId,
        action: 'transaction.reconciled',
        entityType: 'transaction',
        entityId: existing.id,
        metadata: { outcome: 'PENDING', stellarTxHash, trigger },
        context,
      });
      return {
        resourceType: 'transaction',
        resourceId: existing.id,
        outcome: 'PENDING',
        stellarTxHash,
        failureReason: null,
      };
    }

    let outcome: 'CONFIRMED' | 'FAILED';
    let failureReason: string | null = null;

    if (!details.transaction.successful) {
      outcome = 'FAILED';
      failureReason = 'Stellar transaction was not successful';
    } else {
      const matchError = this.transactionExpectationError(existing);
      if (matchError) {
        outcome = 'FAILED';
        failureReason = matchError;
      } else {
        const payment = findMatchingPayment(
          details.payments,
          this.buildTransactionPaymentExpectation(existing),
        );
        if (!payment) {
          outcome = 'FAILED';
          failureReason = 'No matching payment operation found in Stellar transaction';
        } else {
          outcome = 'CONFIRMED';
        }
      }
    }

    const result = await this.prisma.transaction.updateMany({
      where: {
        id: existing.id,
        userId: existing.userId,
        status: TransactionStatus.SUBMITTED,
      },
      data: {
        status: outcome === 'CONFIRMED' ? TransactionStatus.CONFIRMED : TransactionStatus.FAILED,
        reconciledAt: now,
        failureReason,
      },
    });
    if (result.count !== 1) {
      if (trigger === 'worker') {
        return this.skipped('transaction', existing.id);
      }
      throw new ConflictException('Transaction status changed during reconciliation');
    }

    await this.auditService.record({
      userId: existing.userId,
      action: 'transaction.reconciled',
      entityType: 'transaction',
      entityId: existing.id,
      metadata: {
        outcome,
        stellarTxHash,
        trigger,
        ...(failureReason ? { failureReason } : {}),
      },
      context,
    });
    await this.notifyOutcome({
      resourceType: 'transaction',
      resourceId: existing.id,
      userId: existing.userId,
      outcome,
      stellarTxHash,
      failureReason,
      amount: existing.amount.toString(),
      symbol: existing.assetSymbol,
    });

    return {
      resourceType: 'transaction',
      resourceId: existing.id,
      outcome,
      stellarTxHash,
      failureReason,
    };
  }

  private async processDeposit(
    existing: DepositWithRelations,
    trigger: ReconciliationTrigger,
    context?: AuditContext,
  ): Promise<ReconciliationResult> {
    const stellarTxHash = existing.stellarTxHash as string;
    const details = await this.stellarClient.getTransactionWithPayments(stellarTxHash);
    const now = new Date();

    if (!details) {
      const updated = await this.prisma.deposit.updateMany({
        where: {
          id: existing.id,
          userId: existing.userId,
          status: TransferStatus.SUBMITTED,
        },
        data: { reconciledAt: now },
      });
      if (updated.count !== 1) {
        return this.skipped('deposit', existing.id);
      }
      await this.auditService.record({
        userId: existing.userId,
        action: 'deposit.reconciled',
        entityType: 'deposit',
        entityId: existing.id,
        metadata: { outcome: 'PENDING', stellarTxHash, trigger },
        context,
      });
      return {
        resourceType: 'deposit',
        resourceId: existing.id,
        outcome: 'PENDING',
        stellarTxHash,
        failureReason: null,
      };
    }

    let outcome: 'CONFIRMED' | 'FAILED';
    let failureReason: string | null = null;

    if (!details.transaction.successful) {
      outcome = 'FAILED';
      failureReason = 'Stellar transaction was not successful';
    } else if (!existing.asset) {
      outcome = 'FAILED';
      failureReason = 'Deposit asset reference is no longer available';
    } else {
      const payment = findMatchingPayment(details.payments, {
        to: existing.wallet.address,
        amount: new Prisma.Decimal(existing.amount),
        asset: existing.asset,
      });
      if (!payment) {
        outcome = 'FAILED';
        failureReason = 'No matching payment operation found in Stellar transaction';
      } else {
        outcome = 'CONFIRMED';
      }
    }

    const result = await this.prisma.deposit.updateMany({
      where: {
        id: existing.id,
        userId: existing.userId,
        status: TransferStatus.SUBMITTED,
      },
      data: {
        status: outcome === 'CONFIRMED' ? TransferStatus.CONFIRMED : TransferStatus.FAILED,
        reconciledAt: now,
        failureReason,
      },
    });
    if (result.count !== 1) {
      if (trigger === 'worker') {
        return this.skipped('deposit', existing.id);
      }
      throw new ConflictException('Deposit status changed during reconciliation');
    }

    await this.auditService.record({
      userId: existing.userId,
      action: 'deposit.reconciled',
      entityType: 'deposit',
      entityId: existing.id,
      metadata: {
        outcome,
        stellarTxHash,
        trigger,
        ...(failureReason ? { failureReason } : {}),
      },
      context,
    });
    await this.notifyOutcome({
      resourceType: 'deposit',
      resourceId: existing.id,
      userId: existing.userId,
      outcome,
      stellarTxHash,
      failureReason,
      amount: existing.amount.toString(),
      symbol: existing.asset?.symbol ?? 'asset',
    });

    return {
      resourceType: 'deposit',
      resourceId: existing.id,
      outcome,
      stellarTxHash,
      failureReason,
    };
  }

  private async processWithdrawal(
    existing: WithdrawalWithRelations,
    trigger: ReconciliationTrigger,
    context?: AuditContext,
  ): Promise<ReconciliationResult> {
    const stellarTxHash = existing.stellarTxHash as string;
    const details = await this.stellarClient.getTransactionWithPayments(stellarTxHash);
    const now = new Date();

    if (!details) {
      const updated = await this.prisma.withdrawal.updateMany({
        where: {
          id: existing.id,
          userId: existing.userId,
          status: TransferStatus.SUBMITTED,
        },
        data: { reconciledAt: now },
      });
      if (updated.count !== 1) {
        return this.skipped('withdrawal', existing.id);
      }
      await this.auditService.record({
        userId: existing.userId,
        action: 'withdrawal.reconciled',
        entityType: 'withdrawal',
        entityId: existing.id,
        metadata: { outcome: 'PENDING', stellarTxHash, trigger },
        context,
      });
      return {
        resourceType: 'withdrawal',
        resourceId: existing.id,
        outcome: 'PENDING',
        stellarTxHash,
        failureReason: null,
      };
    }

    let outcome: 'CONFIRMED' | 'FAILED';
    let failureReason: string | null = null;

    if (!details.transaction.successful) {
      outcome = 'FAILED';
      failureReason = 'Stellar transaction was not successful';
    } else if (!existing.destinationAddress) {
      outcome = 'FAILED';
      failureReason = 'Withdrawal has no destination address';
    } else if (!existing.asset) {
      outcome = 'FAILED';
      failureReason = 'Withdrawal asset reference is no longer available';
    } else {
      const payment = findMatchingPayment(details.payments, {
        from: existing.wallet.address,
        to: existing.destinationAddress,
        amount: new Prisma.Decimal(existing.amount),
        asset: existing.asset,
      });
      if (!payment) {
        outcome = 'FAILED';
        failureReason = 'No matching payment operation found in Stellar transaction';
      } else {
        outcome = 'CONFIRMED';
      }
    }

    const result = await this.prisma.withdrawal.updateMany({
      where: {
        id: existing.id,
        userId: existing.userId,
        status: TransferStatus.SUBMITTED,
      },
      data: {
        status: outcome === 'CONFIRMED' ? TransferStatus.CONFIRMED : TransferStatus.FAILED,
        reconciledAt: now,
        failureReason,
      },
    });
    if (result.count !== 1) {
      if (trigger === 'worker') {
        return this.skipped('withdrawal', existing.id);
      }
      throw new ConflictException('Withdrawal status changed during reconciliation');
    }

    await this.auditService.record({
      userId: existing.userId,
      action: 'withdrawal.reconciled',
      entityType: 'withdrawal',
      entityId: existing.id,
      metadata: {
        outcome,
        stellarTxHash,
        trigger,
        ...(failureReason ? { failureReason } : {}),
      },
      context,
    });
    await this.notifyOutcome({
      resourceType: 'withdrawal',
      resourceId: existing.id,
      userId: existing.userId,
      outcome,
      stellarTxHash,
      failureReason,
      amount: existing.amount.toString(),
      symbol: existing.asset?.symbol ?? 'asset',
    });

    return {
      resourceType: 'withdrawal',
      resourceId: existing.id,
      outcome,
      stellarTxHash,
      failureReason,
    };
  }

  private async notifyOutcome(input: {
    resourceType: ReconciliationResourceType;
    resourceId: string;
    userId: string;
    outcome: 'CONFIRMED' | 'FAILED';
    stellarTxHash: string;
    failureReason: string | null;
    amount: string;
    symbol: string;
  }): Promise<void> {
    const label = this.capitalize(input.resourceType);
    const confirmed = input.outcome === 'CONFIRMED';
    const title = `${label} ${confirmed ? 'confirmed' : 'failed'}`;
    const body = confirmed
      ? `Your ${input.resourceType} of ${input.amount} ${input.symbol} was confirmed on Stellar.`
      : `Your ${input.resourceType} of ${input.amount} ${input.symbol} failed: ${
          input.failureReason ?? 'reconciliation failed'
        }.`;

    try {
      await this.notificationsService.create({
        userId: input.userId,
        type: `${input.resourceType}.${input.outcome.toLowerCase()}`,
        title,
        body,
        dedupeKey: `reconciliation:${input.resourceType}:${input.resourceId}`,
        metadata: {
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          outcome: input.outcome,
          stellarTxHash: input.stellarTxHash,
          ...(input.failureReason ? { failureReason: input.failureReason } : {}),
        },
      });
    } catch (error) {
      this.logger.warn(
        `Failed to create reconciliation notification for ${input.resourceType} ${
          input.resourceId
        }: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }

  private transactionExpectationError(transaction: Transaction): string | null {
    switch (transaction.type) {
      case 'DEPOSIT':
        return transaction.destinationAccount
          ? null
          : 'Deposit transaction requires destinationAccount for reconciliation';
      case 'WITHDRAWAL':
      case 'TRANSFER':
        return transaction.sourceAccount && transaction.destinationAccount
          ? null
          : 'Transaction requires sourceAccount and destinationAccount for reconciliation';
      case 'FEE':
        return transaction.sourceAccount
          ? null
          : 'Fee transaction requires sourceAccount for reconciliation';
      default:
        return transaction.sourceAccount || transaction.destinationAccount
          ? null
          : 'Transaction requires sourceAccount or destinationAccount for reconciliation';
    }
  }

  private buildTransactionPaymentExpectation(transaction: Transaction): PaymentExpectation {
    const amount = new Prisma.Decimal(transaction.amount);
    switch (transaction.type) {
      case 'DEPOSIT':
        return {
          to: transaction.destinationAccount,
          amount,
          assetSymbol: transaction.assetSymbol,
        };
      case 'WITHDRAWAL':
      case 'TRANSFER':
        return {
          from: transaction.sourceAccount,
          to: transaction.destinationAccount,
          amount,
          assetSymbol: transaction.assetSymbol,
        };
      case 'FEE':
        return {
          from: transaction.sourceAccount,
          amount,
          assetSymbol: transaction.assetSymbol,
        };
      default:
        return {
          from: transaction.sourceAccount ?? undefined,
          to: transaction.destinationAccount ?? undefined,
          amount,
          assetSymbol: transaction.assetSymbol,
        };
    }
  }

  private skipped(
    resourceType: ReconciliationResourceType,
    resourceId: string,
  ): ReconciliationResult {
    return { resourceType, resourceId, outcome: 'SKIPPED' };
  }

  private capitalize(value: string): string {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }
}
