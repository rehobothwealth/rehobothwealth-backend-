import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Keypair } from '@stellar/stellar-sdk';
import { StellarClientService } from './stellar-client.service';

describe('StellarClientService', () => {
  const configValues: Record<string, string | undefined> = {
    'stellar.network': 'testnet',
    'stellar.horizonUrl': 'https://horizon-testnet.stellar.org',
    'stellar.networkPassphrase': 'Test SDF Network ; September 2015',
    'stellar.sorobanRpcUrl': 'https://soroban-testnet.stellar.org',
  };
  const configService = {
    getOrThrow: jest.fn((key: string) => configValues[key]),
    get: jest.fn((key: string) => configValues[key]),
  } as unknown as ConfigService;
  const service = new StellarClientService(configService);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns the configured Stellar network info', () => {
    expect(service.getNetworkInfo()).toEqual({
      network: 'testnet',
      horizonUrl: 'https://horizon-testnet.stellar.org',
      networkPassphrase: 'Test SDF Network ; September 2015',
      sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
    });
  });

  it('validates Ed25519 public keys and rejects secrets or malformed values', () => {
    expect(
      service.isValidPublicKey('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'),
    ).toBe(true);
    expect(
      service.isValidPublicKey('SAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'),
    ).toBe(false);
    expect(service.isValidPublicKey('not-a-stellar-address')).toBe(false);
  });

  it('verifies SEP-53 wallet signatures and rejects tampered or malformed signatures', () => {
    const keypair = Keypair.random();
    const otherKeypair = Keypair.random();
    const message = [
      'RehobothWealth API wallet ownership verification',
      'Network: testnet',
      `Nonce: ${'a'.repeat(64)}`,
    ].join('\n');
    const signature = Buffer.from(keypair.signMessage(message)).toString('base64');

    expect(service.verifyWalletSignature(keypair.publicKey(), message, signature)).toBe(true);
    expect(service.verifyWalletSignature(keypair.publicKey(), `${message}\nextra`, signature)).toBe(
      false,
    );
    expect(service.verifyWalletSignature(otherKeypair.publicKey(), message, signature)).toBe(false);
    expect(service.verifyWalletSignature(keypair.publicKey(), message, 'not-base64')).toBe(false);
    expect(service.verifyWalletSignature('not-a-public-key', message, signature)).toBe(false);
    expect(service.verifyWalletSignature(keypair.publicKey(), message, 'AAAA')).toBe(false);
  });

  it('normalizes valid Stellar transaction hashes and rejects malformed hashes', () => {
    const hash = 'A'.repeat(64);
    expect(service.normalizeTransactionHash(` ${hash} `)).toBe('a'.repeat(64));
    expect(service.normalizeTransactionHash('a'.repeat(63))).toBeNull();
    expect(service.normalizeTransactionHash('g'.repeat(64))).toBeNull();
  });

  it('maps Horizon transaction and payment operations', async () => {
    const hash = 'b'.repeat(64);
    const source = Keypair.random().publicKey();
    const destination = Keypair.random().publicKey();
    const issuer = Keypair.random().publicKey();
    const operationBuilder = {
      forTransaction: jest.fn(),
      includeFailed: jest.fn(),
      limit: jest.fn(),
      call: jest.fn().mockResolvedValue({
        records: [
          {
            type: 'payment',
            id: 'op-1',
            transaction_hash: hash,
            transaction_successful: true,
            source_account: source,
            from: source,
            to: destination,
            asset_type: 'credit_alphanum4',
            asset_code: 'USDC',
            asset_issuer: issuer,
            amount: '10.0000000',
            created_at: '2026-01-01T00:00:00Z',
          },
          {
            type: 'manage_data',
            id: 'op-2',
          },
        ],
      }),
    };
    operationBuilder.forTransaction.mockReturnValue(operationBuilder);
    operationBuilder.includeFailed.mockReturnValue(operationBuilder);
    operationBuilder.limit.mockReturnValue(operationBuilder);

    const server = {
      transactions: jest.fn(() => ({
        transaction: jest.fn(() => ({
          call: jest.fn().mockResolvedValue({
            hash,
            successful: true,
            source_account: source,
            ledger_attr: 42,
            created_at: '2026-01-01T00:00:00Z',
          }),
        })),
      })),
      operations: jest.fn(() => operationBuilder),
    };
    jest
      .spyOn(service as unknown as { getHorizonServer: () => unknown }, 'getHorizonServer')
      .mockReturnValue(server);

    const result = await service.getTransactionWithPayments(hash);

    expect(operationBuilder.forTransaction).toHaveBeenCalledWith(hash);
    expect(operationBuilder.includeFailed).toHaveBeenCalledWith(true);
    expect(result).toEqual({
      transaction: {
        hash,
        successful: true,
        sourceAccount: source,
        ledger: 42,
        createdAt: '2026-01-01T00:00:00Z',
      },
      payments: [
        {
          id: 'op-1',
          transactionHash: hash,
          transactionSuccessful: true,
          sourceAccount: source,
          from: source,
          to: destination,
          assetType: 'credit_alphanum4',
          assetCode: 'USDC',
          assetIssuer: issuer,
          amount: '10.0000000',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
    });
  });

  it('returns null when Horizon reports a missing transaction', async () => {
    const hash = 'c'.repeat(64);
    const server = {
      transactions: jest.fn(() => ({
        transaction: jest.fn(() => ({
          call: jest.fn().mockRejectedValue({ response: { status: 404 } }),
        })),
      })),
    };
    jest
      .spyOn(service as unknown as { getHorizonServer: () => unknown }, 'getHorizonServer')
      .mockReturnValue(server);

    await expect(service.getTransactionWithPayments(hash)).resolves.toBeNull();
  });

  it('wraps unexpected Horizon failures and rejects invalid hashes', async () => {
    const hash = 'd'.repeat(64);
    const server = {
      transactions: jest.fn(() => ({
        transaction: jest.fn(() => ({
          call: jest.fn().mockRejectedValue(new Error('network down')),
        })),
      })),
    };
    jest
      .spyOn(service as unknown as { getHorizonServer: () => unknown }, 'getHorizonServer')
      .mockReturnValue(server);

    await expect(service.getTransactionWithPayments(hash)).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(service.getTransactionWithPayments('not-a-hash')).rejects.toThrow(
      BadRequestException,
    );
  });
});
