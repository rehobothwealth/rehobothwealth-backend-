import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Asset, Prisma, TransferStatus, Wallet, Withdrawal } from '@prisma/client';
import { ReconciliationQueueService } from '../../blockchain/stellar/reconciliation-queue.service';
import { ReconciliationService } from '../../blockchain/stellar/reconciliation.service';
import { StellarClientService } from '../../blockchain/stellar/stellar-client.service';
import { AuthorizeActionDto } from '../../common/dto/authorize-action.dto';
import { SubmitStellarTxDto } from '../../common/dto/submit-stellar-tx.dto';
import { normalizePositiveAmount } from '../../common/utils/amount.util';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { RiskEngineService } from '../../risk/risk-engine.service';
import { lockUserRisk } from '../../risk/risk-lock.util';
import { RiskDecision } from '../../risk/risk.constants';
import { AuditContext, AuditService } from '../audit/audit.service';
import { CreateWithdrawalDto } from './dto/create-withdrawal.dto';

@Injectable()
export class WithdrawalsService {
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
    dto: CreateWithdrawalDto,
    context?: AuditContext,
  ): Promise<Withdrawal> {
    const amount = normalizePositiveAmount(dto.amount);
    const destinationAddress = dto.destinationAddress.trim();
    if (!this.stellarClient.isValidPublicKey(destinationAddress)) {
      throw new BadRequestException('destinationAddress must be a valid Stellar public key');
    }
    const wallet = await this.findUsableWallet(userId, dto.walletId);
    const asset = await this.findUsableAsset(dto.assetId);
    if (dto.vaultId !== undefined) {
      await this.findOwnedVault(userId, dto.vaultId);
    }

    const withdrawal = await this.prisma.withdrawal.create({
      data: {
        userId,
        walletId: wallet.id,
        assetId: asset.id,
        vaultId: dto.vaultId ?? null,
        amount,
        destinationAddress,
      },
    });

    await this.auditService.record({
      userId,
      action: 'withdrawal.created',
      entityType: 'withdrawal',
      entityId: withdrawal.id,
      metadata: {
        walletId: withdrawal.walletId,
        assetId: withdrawal.assetId,
        vaultId: withdrawal.vaultId,
        destinationAddress: withdrawal.destinationAddress,
        amount: withdrawal.amount.toString(),
        status: withdrawal.status,
      },
      context,
    });

    return withdrawal;
  }

  listForUser(userId: string): Promise<Withdrawal[]> {
    return this.prisma.withdrawal.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findForUser(userId: string, withdrawalId: string): Promise<Withdrawal> {
    const withdrawal = await this.prisma.withdrawal.findFirst({
      where: { id: withdrawalId, userId },
    });
    if (!withdrawal) {
      throw new NotFoundException('Withdrawal not found');
    }
    return withdrawal;
  }

  async authorize(
    userId: string,
    withdrawalId: string,
    dto: AuthorizeActionDto,
    context?: AuditContext,
  ): Promise<Withdrawal> {
    if (dto.confirm !== true) {
      throw new BadRequestException('confirm must be true to explicitly authorize this action');
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockUserRisk(tx, userId);
      const existing = await tx.withdrawal.findFirst({
        where: { id: withdrawalId, userId },
      });
      if (!existing) {
        throw new NotFoundException('Withdrawal not found');
      }
      if (existing.status !== TransferStatus.PENDING) {
        throw new ConflictException('Only pending withdrawals can be authorized');
      }

      const risk = await this.riskEngine.evaluateWithdrawal(userId, existing.amount, tx);
      if (!risk.allowed) {
        const result = await tx.withdrawal.updateMany({
          where: { id: withdrawalId, userId, status: TransferStatus.PENDING },
          data: { riskDecision: risk as unknown as Prisma.InputJsonValue },
        });
        if (result.count !== 1) {
          throw new ConflictException('Only pending withdrawals can be authorized');
        }
        return { allowed: false as const, risk, existing };
      }

      const authorizedAt = new Date();
      const result = await tx.withdrawal.updateMany({
        where: { id: withdrawalId, userId, status: TransferStatus.PENDING },
        data: {
          status: TransferStatus.AUTHORIZED,
          authorizedAt,
          riskDecision: risk as unknown as Prisma.InputJsonValue,
        },
      });
      if (result.count !== 1) {
        throw new ConflictException('Only pending withdrawals can be authorized');
      }
      return { allowed: true as const, risk, existing, authorizedAt };
    });

    if (!outcome.allowed) {
      await this.auditService.record({
        userId,
        action: 'withdrawal.risk_rejected',
        entityType: 'withdrawal',
        entityId: outcome.existing.id,
        metadata: {
          decision: outcome.risk.decision,
          reasons: outcome.risk.reasons,
          checks: outcome.risk.checks,
        },
        context,
      });
      throw new UnprocessableEntityException({
        message: 'Withdrawal rejected by deterministic risk policy',
        reasons: outcome.risk.reasons,
        decision: outcome.risk,
      });
    }

    await this.auditService.record({
      userId,
      action: 'withdrawal.authorized',
      entityType: 'withdrawal',
      entityId: outcome.existing.id,
      metadata: {
        decision: outcome.risk.decision,
        riskDecision: this.toAuditRiskSummary(outcome.risk),
        authorizedAt: outcome.authorizedAt.toISOString(),
      },
      context,
    });

    return this.findForUser(userId, withdrawalId);
  }

  async submit(
    userId: string,
    withdrawalId: string,
    dto: SubmitStellarTxDto,
    context?: AuditContext,
  ): Promise<Withdrawal> {
    const existing = await this.findForUser(userId, withdrawalId);
    if (existing.status !== TransferStatus.AUTHORIZED) {
      throw new ConflictException('Only authorized withdrawals can be submitted');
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
      result = await this.prisma.withdrawal.updateMany({
        where: { id: withdrawalId, userId, status: TransferStatus.AUTHORIZED },
        data: {
          status: TransferStatus.SUBMITTED,
          stellarTxHash: hash,
          submittedAt,
          reconciledAt: null,
          failureReason: null,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Stellar transaction hash is already in use');
      }
      throw error;
    }
    if (result.count !== 1) {
      throw new ConflictException('Only authorized withdrawals can be submitted');
    }

    await this.auditService.record({
      userId,
      action: 'withdrawal.submitted',
      entityType: 'withdrawal',
      entityId: existing.id,
      metadata: { stellarTxHash: hash, submittedAt: submittedAt.toISOString() },
      context,
    });
    await this.reconciliationQueue.enqueueReconciliation('withdrawal', existing.id);

    return this.findForUser(userId, withdrawalId);
  }

  reconcile(userId: string, withdrawalId: string, context?: AuditContext): Promise<Withdrawal> {
    return this.reconciliationService.reconcileWithdrawalForUser(userId, withdrawalId, context);
  }

  async cancel(userId: string, withdrawalId: string, context?: AuditContext): Promise<Withdrawal> {
    const existing = await this.findForUser(userId, withdrawalId);
    if (
      existing.status !== TransferStatus.PENDING &&
      existing.status !== TransferStatus.AUTHORIZED
    ) {
      throw new ConflictException('Only pending or authorized withdrawals can be cancelled');
    }

    const result = await this.prisma.withdrawal.updateMany({
      where: {
        id: withdrawalId,
        userId,
        status: { in: [TransferStatus.PENDING, TransferStatus.AUTHORIZED] },
      },
      data: { status: TransferStatus.CANCELLED },
    });
    if (result.count !== 1) {
      throw new ConflictException('Only pending or authorized withdrawals can be cancelled');
    }

    await this.auditService.record({
      userId,
      action: 'withdrawal.cancelled',
      entityType: 'withdrawal',
      entityId: existing.id,
      metadata: { previousStatus: existing.status },
      context,
    });

    return this.findForUser(userId, withdrawalId);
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

  private async findUsableAsset(assetId: string): Promise<Asset> {
    const asset = await this.prisma.asset.findUnique({ where: { id: assetId } });
    if (!asset) {
      throw new NotFoundException('Asset not found');
    }
    if (!asset.isActive) {
      throw new BadRequestException('Asset is not active');
    }
    const network = this.stellarClient.getNetworkInfo().network;
    if (asset.network !== network) {
      throw new BadRequestException('Asset is not available on the configured Stellar network');
    }
    return asset;
  }

  private async findOwnedVault(userId: string, vaultId: string): Promise<void> {
    const vault = await this.prisma.vault.findFirst({
      where: { id: vaultId, userId },
      select: { id: true },
    });
    if (!vault) {
      throw new NotFoundException('Vault not found');
    }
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
}
