import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma, Transaction, TransactionStatus, Wallet } from '@prisma/client';
import { ReconciliationQueueService } from '../../blockchain/stellar/reconciliation-queue.service';
import { ReconciliationService } from '../../blockchain/stellar/reconciliation.service';
import { StellarClientService } from '../../blockchain/stellar/stellar-client.service';
import { AuthorizeActionDto } from '../../common/dto/authorize-action.dto';
import { SubmitStellarTxDto } from '../../common/dto/submit-stellar-tx.dto';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { RiskEngineService } from '../../risk/risk-engine.service';
import { lockUserRisk } from '../../risk/risk-lock.util';
import { RiskDecision } from '../../risk/risk.constants';
import { AuditContext, AuditService } from '../audit/audit.service';
import { AMOUNT_PATTERN, CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stellarClient: StellarClientService,
    private readonly riskEngine: RiskEngineService,
    private readonly auditService: AuditService,
    private readonly reconciliationService: ReconciliationService,
    private readonly reconciliationQueue: ReconciliationQueueService,
  ) {}

  async create(
    userId: string,
    dto: CreateTransactionDto,
    context?: AuditContext,
  ): Promise<Transaction> {
    const type = dto.type;
    const amount = this.normalizeAmount(dto.amount);
    const assetSymbol = this.normalizeAssetSymbol(dto.assetSymbol);
    const destinationAccount = this.normalizeOptionalAddress(
      dto.destinationAccount,
      'destinationAccount',
    );
    const memo = this.normalizeMemo(dto.memo);
    const metadata = this.normalizeMetadata(dto.metadata);

    let walletId: string | null = null;
    let sourceAccount: string | null = null;

    if (dto.walletId !== undefined) {
      const wallet = await this.findUsableWallet(userId, dto.walletId);
      if (dto.sourceAccount !== undefined) {
        const normalizedSource = this.normalizeAddress(dto.sourceAccount, 'sourceAccount');
        if (normalizedSource !== wallet.address) {
          throw new BadRequestException('sourceAccount must match the selected wallet');
        }
      }
      walletId = wallet.id;
      sourceAccount = wallet.address;
    } else if (dto.sourceAccount !== undefined) {
      const wallet = await this.resolveWalletForSourceAccount(userId, dto.sourceAccount);
      walletId = wallet.id;
      sourceAccount = wallet.address;
    }

    const transaction = await this.prisma.transaction.create({
      data: {
        userId,
        walletId,
        type,
        amount,
        assetSymbol,
        sourceAccount,
        destinationAccount: destinationAccount ?? null,
        memo: memo ?? null,
        ...(metadata !== undefined ? { metadata } : {}),
      },
    });

    await this.auditService.record({
      userId,
      action: 'transaction.created',
      entityType: 'transaction',
      entityId: transaction.id,
      metadata: {
        type: transaction.type,
        status: transaction.status,
        assetSymbol: transaction.assetSymbol,
        walletId: transaction.walletId,
      },
      context,
    });

    return transaction;
  }

  listForUser(userId: string): Promise<Transaction[]> {
    return this.prisma.transaction.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findForUser(userId: string, transactionId: string): Promise<Transaction> {
    const transaction = await this.prisma.transaction.findFirst({
      where: { id: transactionId, userId },
    });

    if (!transaction) {
      throw new NotFoundException('Transaction not found');
    }

    return transaction;
  }

  async update(
    userId: string,
    transactionId: string,
    dto: UpdateTransactionDto,
    context?: AuditContext,
  ): Promise<Transaction> {
    const existing = await this.findForUser(userId, transactionId);

    if (existing.status !== TransactionStatus.PENDING) {
      throw new ConflictException('Only pending transactions can be updated');
    }

    const type = dto.type ?? existing.type;
    const amount = dto.amount !== undefined ? this.normalizeAmount(dto.amount) : existing.amount;
    const assetSymbol =
      dto.assetSymbol !== undefined
        ? this.normalizeAssetSymbol(dto.assetSymbol)
        : existing.assetSymbol;
    const destinationAccount =
      dto.destinationAccount !== undefined
        ? (this.normalizeOptionalAddress(dto.destinationAccount, 'destinationAccount') ?? null)
        : existing.destinationAccount;
    const memo = dto.memo !== undefined ? this.normalizeMemo(dto.memo) : existing.memo;

    const { walletId, sourceAccount } = await this.resolveWalletUpdate(userId, existing, dto);

    const data: Prisma.TransactionUncheckedUpdateInput = {
      type,
      amount,
      assetSymbol,
      walletId,
      sourceAccount,
      destinationAccount,
      memo,
    };

    if (dto.metadata !== undefined) {
      data.metadata =
        dto.metadata === null
          ? Prisma.DbNull
          : (this.normalizeMetadata(dto.metadata) as Prisma.InputJsonValue);
    }

    const transaction = await this.prisma.transaction.update({
      where: { id: transactionId },
      data,
    });

    await this.auditService.record({
      userId,
      action: 'transaction.updated',
      entityType: 'transaction',
      entityId: transaction.id,
      metadata: {
        type: transaction.type,
        status: transaction.status,
        assetSymbol: transaction.assetSymbol,
        walletId: transaction.walletId,
      },
      context,
    });

    return transaction;
  }

  async remove(
    userId: string,
    transactionId: string,
    context?: AuditContext,
  ): Promise<Transaction> {
    const existing = await this.findForUser(userId, transactionId);

    if (existing.status !== TransactionStatus.PENDING) {
      throw new ConflictException('Only pending transactions can be deleted');
    }

    let transaction: Transaction;
    try {
      transaction = await this.prisma.transaction.delete({ where: { id: transactionId } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Transaction not found');
      }
      throw error;
    }

    await this.auditService.record({
      userId,
      action: 'transaction.deleted',
      entityType: 'transaction',
      entityId: existing.id,
      metadata: { type: existing.type, assetSymbol: existing.assetSymbol },
      context,
    });

    return transaction;
  }

  async authorize(
    userId: string,
    transactionId: string,
    dto: AuthorizeActionDto,
    context?: AuditContext,
  ): Promise<Transaction> {
    if (dto.confirm !== true) {
      throw new BadRequestException('confirm must be true to explicitly authorize this action');
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockUserRisk(tx, userId);
      const existing = await tx.transaction.findFirst({
        where: { id: transactionId, userId },
      });
      if (!existing) {
        throw new NotFoundException('Transaction not found');
      }
      if (existing.status !== TransactionStatus.PENDING) {
        throw new ConflictException('Only pending transactions can be authorized');
      }

      const risk = await this.riskEngine.evaluateTransaction(userId, existing.amount, tx);
      if (!risk.allowed) {
        const result = await tx.transaction.updateMany({
          where: { id: transactionId, userId, status: TransactionStatus.PENDING },
          data: { riskDecision: risk as unknown as Prisma.InputJsonValue },
        });
        if (result.count !== 1) {
          throw new ConflictException('Only pending transactions can be authorized');
        }
        return { allowed: false as const, risk, existing };
      }

      const authorizedAt = new Date();
      const result = await tx.transaction.updateMany({
        where: { id: transactionId, userId, status: TransactionStatus.PENDING },
        data: {
          status: TransactionStatus.AUTHORIZED,
          authorizedAt,
          riskDecision: risk as unknown as Prisma.InputJsonValue,
        },
      });
      if (result.count !== 1) {
        throw new ConflictException('Only pending transactions can be authorized');
      }
      return { allowed: true as const, risk, existing, authorizedAt };
    });

    if (!outcome.allowed) {
      await this.auditService.record({
        userId,
        action: 'transaction.risk_rejected',
        entityType: 'transaction',
        entityId: outcome.existing.id,
        metadata: {
          decision: outcome.risk.decision,
          reasons: outcome.risk.reasons,
          checks: outcome.risk.checks,
        },
        context,
      });
      throw new UnprocessableEntityException({
        message: 'Transaction rejected by deterministic risk policy',
        reasons: outcome.risk.reasons,
        decision: outcome.risk,
      });
    }

    await this.auditService.record({
      userId,
      action: 'transaction.authorized',
      entityType: 'transaction',
      entityId: outcome.existing.id,
      metadata: {
        decision: outcome.risk.decision,
        riskDecision: this.toAuditRiskSummary(outcome.risk),
        authorizedAt: outcome.authorizedAt.toISOString(),
      },
      context,
    });

    return this.findForUser(userId, transactionId);
  }

  async submit(
    userId: string,
    transactionId: string,
    dto: SubmitStellarTxDto,
    context?: AuditContext,
  ): Promise<Transaction> {
    const existing = await this.findForUser(userId, transactionId);
    if (existing.status !== TransactionStatus.AUTHORIZED) {
      throw new ConflictException('Only authorized transactions can be submitted');
    }

    const hash = this.stellarClient.normalizeTransactionHash(dto.stellarTxHash);
    if (!hash) {
      throw new BadRequestException(
        'stellarTxHash must be a 64-character hexadecimal Stellar transaction hash',
      );
    }
    await this.assertHashUnused(hash);

    const submittedAt = new Date();
    let result: Prisma.BatchPayload;
    try {
      result = await this.prisma.transaction.updateMany({
        where: { id: transactionId, userId, status: TransactionStatus.AUTHORIZED },
        data: {
          status: TransactionStatus.SUBMITTED,
          stellarTxHash: hash,
          submittedAt,
          reconciledAt: null,
          failureReason: null,
        },
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Stellar transaction hash is already in use');
      }
      throw error;
    }
    if (result.count !== 1) {
      throw new ConflictException('Only authorized transactions can be submitted');
    }

    await this.auditService.record({
      userId,
      action: 'transaction.submitted',
      entityType: 'transaction',
      entityId: existing.id,
      metadata: { stellarTxHash: hash, submittedAt: submittedAt.toISOString() },
      context,
    });
    await this.reconciliationQueue.enqueueReconciliation('transaction', existing.id);

    return this.findForUser(userId, transactionId);
  }

  reconcile(userId: string, transactionId: string, context?: AuditContext): Promise<Transaction> {
    return this.reconciliationService.reconcileTransactionForUser(userId, transactionId, context);
  }

  async cancel(
    userId: string,
    transactionId: string,
    context?: AuditContext,
  ): Promise<Transaction> {
    const existing = await this.findForUser(userId, transactionId);
    if (
      existing.status !== TransactionStatus.PENDING &&
      existing.status !== TransactionStatus.AUTHORIZED
    ) {
      throw new ConflictException('Only pending or authorized transactions can be cancelled');
    }

    const result = await this.prisma.transaction.updateMany({
      where: {
        id: transactionId,
        userId,
        status: { in: [TransactionStatus.PENDING, TransactionStatus.AUTHORIZED] },
      },
      data: { status: TransactionStatus.CANCELLED },
    });
    if (result.count !== 1) {
      throw new ConflictException('Only pending or authorized transactions can be cancelled');
    }

    await this.auditService.record({
      userId,
      action: 'transaction.cancelled',
      entityType: 'transaction',
      entityId: existing.id,
      metadata: { previousStatus: existing.status },
      context,
    });

    return this.findForUser(userId, transactionId);
  }

  private async assertHashUnused(hash: string): Promise<void> {
    const [transaction, deposit, withdrawal] = await Promise.all([
      this.prisma.transaction.findUnique({ where: { stellarTxHash: hash }, select: { id: true } }),
      this.prisma.deposit.findUnique({ where: { stellarTxHash: hash }, select: { id: true } }),
      this.prisma.withdrawal.findUnique({ where: { stellarTxHash: hash }, select: { id: true } }),
    ]);
    if (transaction || deposit || withdrawal) {
      throw new ConflictException('Stellar transaction hash is already in use');
    }
  }

  private toAuditRiskSummary(risk: RiskDecision): Record<string, unknown> {
    return {
      decision: risk.decision,
      evaluatedAt: risk.evaluatedAt,
      checks: risk.checks.map((check) => ({
        metric: check.metric,
        passed: check.passed,
        observed: check.observed,
        effectiveLimit: check.effectiveLimit,
      })),
    };
  }

  private isUniqueConstraintError(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }

  private async resolveWalletUpdate(
    userId: string,
    existing: Transaction,
    dto: UpdateTransactionDto,
  ): Promise<{ walletId: string | null; sourceAccount: string | null }> {
    if (dto.walletId !== undefined) {
      if (dto.walletId === null) {
        if (dto.sourceAccount !== undefined && dto.sourceAccount !== null) {
          throw new BadRequestException('sourceAccount cannot be set when walletId is null');
        }
        return { walletId: null, sourceAccount: null };
      }

      const wallet = await this.findUsableWallet(userId, dto.walletId);
      if (dto.sourceAccount !== undefined && dto.sourceAccount !== null) {
        const normalizedSource = this.normalizeAddress(dto.sourceAccount, 'sourceAccount');
        if (normalizedSource !== wallet.address) {
          throw new BadRequestException('sourceAccount must match the selected wallet');
        }
      }
      return { walletId: wallet.id, sourceAccount: wallet.address };
    }

    if (dto.sourceAccount !== undefined) {
      if (dto.sourceAccount === null) {
        return { walletId: null, sourceAccount: null };
      }

      if (existing.walletId !== null) {
        const wallet = await this.findUsableWallet(userId, existing.walletId);
        const normalizedSource = this.normalizeAddress(dto.sourceAccount, 'sourceAccount');
        if (normalizedSource !== wallet.address) {
          throw new BadRequestException('sourceAccount must match the selected wallet');
        }
        return { walletId: wallet.id, sourceAccount: wallet.address };
      }

      const wallet = await this.resolveWalletForSourceAccount(userId, dto.sourceAccount);
      return { walletId: wallet.id, sourceAccount: wallet.address };
    }

    return { walletId: existing.walletId, sourceAccount: existing.sourceAccount };
  }

  private async findUsableWallet(userId: string, walletId: string): Promise<Wallet> {
    const wallet = await this.prisma.wallet.findFirst({
      where: { id: walletId, userId },
    });

    if (!wallet) {
      throw new NotFoundException('Wallet not found');
    }

    if (!wallet.verified) {
      throw new BadRequestException('Wallet must be verified before it can be used');
    }

    return wallet;
  }

  private async resolveWalletForSourceAccount(
    userId: string,
    sourceAccount: string,
  ): Promise<Wallet> {
    this.normalizeAddress(sourceAccount, 'sourceAccount');

    const wallet = await this.prisma.wallet.findFirst({
      where: { address: sourceAccount.trim(), userId, verified: true },
    });

    if (!wallet) {
      throw new BadRequestException(
        'sourceAccount must match a verified Stellar wallet owned by the user',
      );
    }

    return wallet;
  }

  private normalizeAmount(value: string): string {
    const amount = value.trim();
    if (!AMOUNT_PATTERN.test(amount) || new Prisma.Decimal(amount).lte(0)) {
      throw new BadRequestException(
        'amount must be a positive decimal with up to 10 fractional digits',
      );
    }
    return amount;
  }

  private normalizeAssetSymbol(value: string): string {
    const symbol = value.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,12}$/.test(symbol)) {
      throw new BadRequestException('assetSymbol must be 1-12 alphanumeric characters');
    }
    return symbol;
  }

  private normalizeAddress(value: string, field: string): string {
    const address = value.trim();
    if (!this.stellarClient.isValidPublicKey(address)) {
      throw new BadRequestException(`${field} must be a valid Stellar public key`);
    }
    return address;
  }

  private normalizeOptionalAddress(
    value: string | null | undefined,
    field: string,
  ): string | null | undefined {
    if (value === undefined || value === null) {
      return value;
    }
    return this.normalizeAddress(value, field);
  }

  private normalizeMemo(value: string | null | undefined): string | null | undefined {
    if (value === undefined || value === null) {
      return value;
    }
    const memo = value.trim();
    if (memo.length === 0) {
      return null;
    }
    if (memo.length > 256) {
      throw new BadRequestException('memo must not exceed 256 characters');
    }
    return memo;
  }

  private normalizeMetadata(
    value: Record<string, unknown> | null | undefined,
  ): Prisma.InputJsonValue | undefined {
    if (value === undefined) {
      return undefined;
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException('metadata must be a JSON object');
    }
    return value as Prisma.InputJsonValue;
  }
}
