import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Wallet } from '@prisma/client';
import { StellarClientService } from '../../blockchain/stellar/stellar-client.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../audit/audit.service';
import { RegisterWalletDto } from './dto/register-wallet.dto';
import { VerifyWalletDto } from './dto/verify-wallet.dto';

@Injectable()
export class WalletsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stellarClient: StellarClientService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
  ) {}

  async register(userId: string, dto: RegisterWalletDto, context?: AuditContext): Promise<Wallet> {
    const address = dto.address.trim();
    if (!this.stellarClient.isValidPublicKey(address)) {
      throw new BadRequestException('Invalid Stellar public key');
    }

    const label = this.normalizeLabel(dto.label);

    let wallet: Wallet;
    try {
      wallet = await this.prisma.wallet.create({
        data: {
          userId,
          address,
          ...(label !== undefined ? { label } : {}),
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Wallet address is already registered');
      }
      throw error;
    }

    await this.auditService.record({
      userId,
      action: 'wallet.registered',
      entityType: 'wallet',
      entityId: wallet.id,
      metadata: { address, verified: wallet.verified },
      context,
    });

    return wallet;
  }

  listForUser(userId: string): Promise<Wallet[]> {
    return this.prisma.wallet.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findForUser(userId: string, walletId: string): Promise<Wallet> {
    const wallet = await this.prisma.wallet.findFirst({
      where: { id: walletId, userId },
    });

    if (!wallet) {
      throw new NotFoundException('Wallet not found');
    }

    return wallet;
  }

  async createChallenge(userId: string, walletId: string, context?: AuditContext) {
    const wallet = await this.findForUser(userId, walletId);

    if (wallet.verified) {
      throw new ConflictException('Wallet is already verified');
    }

    const ttlSeconds = this.configService.get<number>('app.walletChallengeTtlSeconds') ?? 300;
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + ttlSeconds * 1000);
    const nonce = randomBytes(32).toString('hex');
    const network = this.stellarClient.getNetworkInfo().network;
    const appName = this.configService.get<string>('app.name') ?? 'RehobothWealth API';

    const message = [
      `${appName} wallet ownership verification`,
      `Network: ${network}`,
      `Address: ${wallet.address}`,
      `Nonce: ${nonce}`,
      `Issued At: ${issuedAt.toISOString()}`,
      `Expires At: ${expiresAt.toISOString()}`,
    ].join('\n');

    const challenge = await this.prisma.$transaction(async (tx) => {
      await tx.walletVerificationChallenge.updateMany({
        where: { walletId: wallet.id, usedAt: null, expiresAt: { gt: issuedAt } },
        data: { usedAt: issuedAt },
      });

      return tx.walletVerificationChallenge.create({
        data: {
          walletId: wallet.id,
          userId,
          nonce,
          message,
          expiresAt,
        },
      });
    });

    await this.auditService.record({
      userId,
      action: 'wallet.challenge_created',
      entityType: 'wallet',
      entityId: wallet.id,
      metadata: { challengeId: challenge.id, expiresAt: challenge.expiresAt.toISOString() },
      context,
    });

    return {
      challengeId: challenge.id,
      walletId: wallet.id,
      address: wallet.address,
      message: challenge.message,
      nonce: challenge.nonce,
      expiresAt: challenge.expiresAt.toISOString(),
    };
  }

  async verifyWallet(
    userId: string,
    walletId: string,
    dto: VerifyWalletDto,
    context?: AuditContext,
  ): Promise<Wallet> {
    const wallet = await this.findForUser(userId, walletId);

    if (wallet.verified) {
      throw new ConflictException('Wallet is already verified');
    }

    const challenge = await this.prisma.walletVerificationChallenge.findFirst({
      where: {
        id: dto.challengeId,
        walletId: wallet.id,
        userId,
      },
    });

    if (!challenge) {
      throw new BadRequestException('Verification challenge not found for this wallet');
    }

    const now = new Date();

    if (challenge.usedAt) {
      throw new BadRequestException('Verification challenge has already been used');
    }

    if (challenge.expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException('Verification challenge has expired');
    }

    const signatureValid = this.stellarClient.verifyWalletSignature(
      wallet.address,
      challenge.message,
      dto.signature,
    );

    if (!signatureValid) {
      await this.auditService.record({
        userId,
        action: 'wallet.verification_failed',
        entityType: 'wallet',
        entityId: wallet.id,
        metadata: { challengeId: challenge.id },
        context,
      });
      throw new BadRequestException('Invalid wallet signature');
    }

    const verifiedWallet = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.walletVerificationChallenge.updateMany({
        where: {
          id: challenge.id,
          walletId: wallet.id,
          userId,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (consumed.count !== 1) {
        throw new BadRequestException('Verification challenge is no longer valid');
      }

      return tx.wallet.update({
        where: { id: wallet.id },
        data: { verified: true, verifiedAt: now },
      });
    });

    await this.auditService.record({
      userId,
      action: 'wallet.verified',
      entityType: 'wallet',
      entityId: wallet.id,
      metadata: { address: wallet.address, challengeId: challenge.id },
      context,
    });

    return verifiedWallet;
  }

  private normalizeLabel(label?: string): string | undefined {
    if (label === undefined) {
      return undefined;
    }

    const trimmed = label.trim();
    if (trimmed.length === 0) {
      throw new BadRequestException('Wallet label must not be empty');
    }
    return trimmed;
  }
}
