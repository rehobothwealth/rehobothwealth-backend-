import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, UserStatus } from '@prisma/client';
import { StellarClientService } from '../../blockchain/stellar/stellar-client.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditContext, AuditService } from '../audit/audit.service';
import { WalletAuthChallengeDto } from './dto/wallet-auth-challenge.dto';
import { WalletLoginDto } from './dto/wallet-login.dto';

const USER_AUTH_SELECT = {
  id: true,
  email: true,
  displayName: true,
  role: true,
  status: true,
} satisfies Prisma.UserSelect;

export interface WalletAuthChallengeResult {
  challengeId: string;
  address: string;
  message: string;
  nonce: string;
  expiresAt: string;
}

export interface WalletLoginResult {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: string;
  user: {
    id: string;
    email: string | null;
    displayName: string | null;
    role: string;
    status: UserStatus;
  };
  wallet: {
    id: string;
    address: string;
    label: string | null;
    verified: boolean;
    verifiedAt: Date | null;
  };
}

@Injectable()
export class WalletAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stellarClient: StellarClientService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly auditService: AuditService,
  ) {}

  async createChallenge(dto: WalletAuthChallengeDto): Promise<WalletAuthChallengeResult> {
    const address = this.normalizeAddress(dto.address);
    const ttlSeconds = this.configService.get<number>('app.walletChallengeTtlSeconds') ?? 300;
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + ttlSeconds * 1000);
    const nonce = randomBytes(32).toString('hex');
    const network = this.stellarClient.getNetworkInfo().network;
    const appName = this.configService.get<string>('app.name') ?? 'RehobothWealth API';

    const message = [
      `${appName} wallet authentication`,
      `Network: ${network}`,
      `Address: ${address}`,
      `Nonce: ${nonce}`,
      `Issued At: ${issuedAt.toISOString()}`,
      `Expires At: ${expiresAt.toISOString()}`,
    ].join('\n');

    const challenge = await this.prisma.$transaction(async (tx) => {
      await tx.walletAuthChallenge.updateMany({
        where: { address, usedAt: null, expiresAt: { gt: issuedAt } },
        data: { usedAt: issuedAt },
      });

      return tx.walletAuthChallenge.create({
        data: { address, nonce, message, expiresAt },
      });
    });

    return {
      challengeId: challenge.id,
      address,
      message: challenge.message,
      nonce: challenge.nonce,
      expiresAt: challenge.expiresAt.toISOString(),
    };
  }

  async login(dto: WalletLoginDto, context?: AuditContext): Promise<WalletLoginResult> {
    const address = this.normalizeAddress(dto.address);
    const displayName = this.normalizeDisplayName(dto.displayName);

    const challenge = await this.prisma.walletAuthChallenge.findFirst({
      where: { id: dto.challengeId, address },
    });

    if (!challenge) {
      throw new BadRequestException('Authentication challenge not found for this wallet address');
    }

    const now = new Date();

    if (challenge.usedAt) {
      throw new BadRequestException('Authentication challenge has already been used');
    }

    if (challenge.expiresAt.getTime() <= now.getTime()) {
      throw new BadRequestException('Authentication challenge has expired');
    }

    if (!this.stellarClient.verifyWalletSignature(address, challenge.message, dto.signature)) {
      await this.auditService.record({
        action: 'auth.wallet_login_failed',
        entityType: 'wallet',
        metadata: { address, challengeId: challenge.id },
        context,
      });
      throw new BadRequestException('Invalid wallet signature');
    }

    let authResult: Awaited<ReturnType<typeof this.completeLogin>>;
    try {
      authResult = await this.completeLogin(challenge.id, address, displayName, now);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          'Wallet authentication conflict; please request a new challenge',
        );
      }
      throw error;
    }

    const { user, wallet, createdAccount, verifiedNow } = authResult;
    const accessToken = await this.jwtService.signAsync({
      sub: user.id,
      email: user.email,
      role: user.role,
    });

    await this.auditService.record({
      userId: user.id,
      action: 'auth.wallet_login',
      entityType: 'user',
      entityId: user.id,
      metadata: {
        address,
        walletId: wallet.id,
        createdAccount,
        verifiedWallet: verifiedNow,
      },
      context,
    });

    if (verifiedNow) {
      await this.auditService.record({
        userId: user.id,
        action: 'wallet.verified',
        entityType: 'wallet',
        entityId: wallet.id,
        metadata: { address, method: 'wallet_auth' },
        context,
      });
    }

    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: this.configService.getOrThrow<string>('auth.jwtExpiresIn'),
      user: {
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        status: user.status,
      },
      wallet: {
        id: wallet.id,
        address: wallet.address,
        label: wallet.label,
        verified: wallet.verified,
        verifiedAt: wallet.verifiedAt,
      },
    };
  }

  private async completeLogin(
    challengeId: string,
    address: string,
    displayName: string | undefined,
    now: Date,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const consumed = await tx.walletAuthChallenge.updateMany({
        where: {
          id: challengeId,
          address,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (consumed.count !== 1) {
        throw new BadRequestException('Authentication challenge is no longer valid');
      }

      const existingWallet = await tx.wallet.findUnique({
        where: { address },
        include: { user: { select: USER_AUTH_SELECT } },
      });

      if (existingWallet) {
        if (existingWallet.user.status !== UserStatus.ACTIVE) {
          throw new ForbiddenException('Account is not active');
        }

        if (existingWallet.verified) {
          return {
            user: existingWallet.user,
            wallet: existingWallet,
            createdAccount: false,
            verifiedNow: false,
          };
        }

        const wallet = await tx.wallet.update({
          where: { id: existingWallet.id },
          data: { verified: true, verifiedAt: now },
          include: { user: { select: USER_AUTH_SELECT } },
        });

        return {
          user: wallet.user,
          wallet,
          createdAccount: false,
          verifiedNow: true,
        };
      }

      const user = await tx.user.create({
        data: {
          ...(displayName !== undefined ? { displayName } : {}),
        },
        select: USER_AUTH_SELECT,
      });

      const wallet = await tx.wallet.create({
        data: {
          userId: user.id,
          address,
          verified: true,
          verifiedAt: now,
        },
      });

      return {
        user,
        wallet,
        createdAccount: true,
        verifiedNow: true,
      };
    });
  }

  private normalizeAddress(value: string): string {
    const address = value.trim();
    if (!this.stellarClient.isValidPublicKey(address)) {
      throw new BadRequestException('Invalid Stellar public key');
    }
    return address;
  }

  private normalizeDisplayName(value?: string): string | undefined {
    if (value === undefined) {
      return undefined;
    }
    const displayName = value.trim();
    if (displayName.length === 0) {
      throw new BadRequestException('displayName must not be empty');
    }
    return displayName;
  }
}
