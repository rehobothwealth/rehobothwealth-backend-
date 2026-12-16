import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Horizon, Keypair, NotFoundError, StrKey } from '@stellar/stellar-sdk';
import {
  StellarHorizonTransactionDetails,
  StellarHorizonPaymentOperation,
} from './interfaces/stellar-horizon.interface';
import { StellarNetworkInfo } from './interfaces/stellar-network.interface';

const TX_HASH_PATTERN = /^[0-9a-f]{64}$/;

@Injectable()
export class StellarClientService {
  private horizonServer: Horizon.Server | null = null;

  constructor(private readonly configService: ConfigService) {}

  getNetworkInfo(): StellarNetworkInfo {
    return {
      network: this.configService.getOrThrow<string>('stellar.network'),
      horizonUrl: this.configService.getOrThrow<string>('stellar.horizonUrl'),
      networkPassphrase: this.configService.getOrThrow<string>('stellar.networkPassphrase'),
      sorobanRpcUrl: this.configService.get<string>('stellar.sorobanRpcUrl') ?? null,
    };
  }

  isValidPublicKey(address: string): boolean {
    return StrKey.isValidEd25519PublicKey(address);
  }

  normalizeTransactionHash(value: string): string | null {
    const hash = value.trim().toLowerCase();
    return TX_HASH_PATTERN.test(hash) ? hash : null;
  }

  // Verifies a SEP-53 signed message against the wallet's Ed25519 public key.
  // Wallet ownership is never inferred from an address alone.
  verifyWalletSignature(address: string, message: string, signatureBase64: string): boolean {
    if (!this.isValidPublicKey(address)) {
      return false;
    }

    const signature = this.decodeSignature(signatureBase64);
    if (!signature) {
      return false;
    }

    try {
      const keypair = Keypair.fromPublicKey(address);
      return keypair.verifyMessage(message, signature);
    } catch {
      return false;
    }
  }

  async getTransactionWithPayments(
    txHash: string,
  ): Promise<StellarHorizonTransactionDetails | null> {
    const hash = this.normalizeTransactionHash(txHash);
    if (!hash) {
      throw new BadRequestException('Invalid Stellar transaction hash');
    }

    const server = this.getHorizonServer();
    try {
      const transaction = await server.transactions().transaction(hash).call();
      const operationsPage = await server
        .operations()
        .forTransaction(hash)
        .includeFailed(true)
        .limit(200)
        .call();

      const payments: StellarHorizonPaymentOperation[] = operationsPage.records
        .filter((operation) => operation.type === 'payment')
        .map((operation) => ({
          id: operation.id,
          transactionHash: operation.transaction_hash,
          transactionSuccessful: operation.transaction_successful,
          sourceAccount: operation.source_account,
          from: operation.from,
          to: operation.to,
          assetType: operation.asset_type,
          assetCode: operation.asset_code ?? null,
          assetIssuer: operation.asset_issuer ?? null,
          amount: operation.amount,
          createdAt: operation.created_at,
        }));

      return {
        transaction: {
          hash: transaction.hash,
          successful: transaction.successful,
          sourceAccount: transaction.source_account,
          ledger: typeof transaction.ledger_attr === 'number' ? transaction.ledger_attr : null,
          createdAt: transaction.created_at ?? null,
        },
        payments,
      };
    } catch (error) {
      if (this.isNotFoundError(error)) {
        return null;
      }
      throw new ServiceUnavailableException('Stellar Horizon is currently unavailable');
    }
  }

  protected getHorizonServer(): Horizon.Server {
    if (!this.horizonServer) {
      this.horizonServer = new Horizon.Server(this.getNetworkInfo().horizonUrl);
    }
    return this.horizonServer;
  }

  private isNotFoundError(error: unknown): boolean {
    if (error instanceof NotFoundError) {
      return true;
    }
    const status = (error as { response?: { status?: number } } | null)?.response?.status;
    return status === 404;
  }

  private decodeSignature(signatureBase64: string): Buffer | null {
    const trimmed = signatureBase64.trim();
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
      return null;
    }

    const signature = Buffer.from(trimmed, 'base64');
    return signature.length === 64 ? signature : null;
  }
}
