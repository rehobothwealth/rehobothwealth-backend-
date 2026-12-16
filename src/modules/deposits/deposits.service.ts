import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Deposit, Prisma, TransferStatus, Wallet } from '@prisma/client';
import { StellarClientService } from '../../blockchain/stellar/stellar-client.service';
import { ReconciliationQueueService } from '../../blockchain/stellar/reconciliation-queue.service';
import { ReconciliationService } from '../../blockchain/stellar/reconciliation.service';
import { SubmitStellarTxDto } from '../../common/dto/submit-stellar-tx.dto';
import { normalizePositiveAmount } from '../../common/utils/amount.util';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { RiskEngineService } from '../../risk/risk-engine.service';
import { lockUserRisk } from '../../risk/risk-lock.util';
import { AuditContext, AuditService } from '../audit/audit.service';
import { CreateDepositDto } from './dto/create-deposit.dto';

@Injectable()
export class DepositsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stellarClient: StellarClientService,
    private readonly riskEngine: RiskEngineService,
    private readonly auditService: AuditService,
    private readonly reconciliationService: ReconciliationService,
    private readonly reconciliationQueue: ReconciliationQueueService,
  ) {}

  async create(userId: string, dto: CreateDepositDto, context?: AuditContext): Promise<Deposit> {
    const amount = normalizePositiveAmount(dto.amount);
    const wallet = await this.findUsableWallet(userId, dto.walletId);
    const asset = await this.findUsableAsset(dto.assetId);
    if (dto.vaultId !== undefined) {
      await this.findOwnedVault(userId, dto.vaultId);
    }

    const outcome = await this.prisma.$transaction(async (tx) => {
      await lockUserRisk(tx, userId);
      const risk = await this.riskEngine.evaluateDeposit(userId, new Prisma.Decimal(amount), tx);
      if (!risk.allowed) {
        return { allowed: false as const, risk };
      }
      const deposit = await tx.deposit.create({
        data: {
          userId,
          walletId: wallet.id,
          assetId: asset.id,
          vaultId: dto.vaultId ?? null,
          amount,
          riskDecision: risk as unknown as Prisma.InputJsonValue,
        },
      });
      return { allowed: true as const, risk, deposit };
    });

    if (!outcome.allowed) {
      await this.auditService.record({
        userId,
        action: 'deposit.risk_rejected',
        entityType: 'deposit',
        metadata: {
          walletId: wallet.id,
          assetId: asset.id,
          amount,
          decision: outcome.risk.decision,
          reasons: outcome.risk.reasons,
          checks: outcome.risk.checks,
        },
        context,
      });
      throw new UnprocessableEntityException({
        message: 'Deposit rejected by deterministic risk policy',
        reasons: outcome.risk.reasons,
        decision: outcome.risk,
      });
    }

    const { deposit } = outcome;

    await this.auditService.record({
      userId,
      action: 'deposit.created',
      entityType: 'deposit',
      entityId: deposit.id,
      metadata: {
        walletId: deposit.walletId,
        assetId: deposit.assetId,
        vaultId: deposit.vaultId,
        amount: deposit.amount.toString(),
        status: deposit.status,
      },
      context,
    });

    return deposit;
  }

  listForUser(userId: string): Promise<Deposit[]> {
    return this.prisma.deposit.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findForUser(userId: string, depositId: string): Promise<Deposit> {
    const deposit = await this.prisma.deposit.findFirst({
      where: { id: depositId, userId },
    });
    if (!deposit) {
      throw new NotFoundException('Deposit not found');
    }
    return deposit;
  }

  async cancel(userId: string, depositId: string, context?: AuditContext): Promise<Deposit> {
    const existing = await this.findForUser(userId, depositId);
    if (existing.status !== TransferStatus.PENDING) {
      throw new ConflictException('Only pending deposits can be cancelled');
    }

    const result = await this.prisma.deposit.updateMany({
      where: { id: depositId, userId, status: TransferStatus.PENDING },
      data: { status: TransferStatus.CANCELLED },
    });
    if (result.count !== 1) {
      throw new ConflictException('Only pending deposits can be cancelled');
    }

    await this.auditService.record({
      userId,
      action: 'deposit.cancelled',
      entityType: 'deposit',
      entityId: existing.id,
      metadata: { previousStatus: existing.status },
      context,
    });

    return this.findForUser(userId, depositId);
  }

  async submit(
    userId: string,
    depositId: string,
    dto: SubmitStellarTxDto,
    context?: AuditContext,
  ): Promise<Deposit> {
    const existing = await this.findForUser(userId, depositId);
    if (existing.status !== TransferStatus.PENDING) {
      throw new ConflictException('Only pending deposits can be submitted');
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
      result = await this.prisma.deposit.updateMany({
        where: { id: depositId, userId, status: TransferStatus.PENDING },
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
      throw new ConflictException('Only pending deposits can be submitted');
    }

    await this.auditService.record({
      userId,
      action: 'deposit.submitted',
      entityType: 'deposit',
      entityId: existing.id,
      metadata: { stellarTxHash: hash, submittedAt: submittedAt.toISOString() },
      context,
    });
    await this.reconciliationQueue.enqueueReconciliation('deposit', existing.id);

    return this.findForUser(userId, depositId);
  }

  reconcile(userId: string, depositId: string, context?: AuditContext): Promise<Deposit> {
    return this.reconciliationService.reconcileDepositForUser(userId, depositId, context);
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

  private async findUsableAsset(assetId: string) {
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
}
