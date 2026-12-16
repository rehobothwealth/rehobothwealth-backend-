import { createHash } from 'node:crypto';
import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AssetType, NotificationStatus, TransactionStatus, TransferStatus } from '@prisma/client';
import { Keypair } from '@stellar/stellar-sdk';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { StellarHorizonTransactionDetails } from '../src/blockchain/stellar/interfaces/stellar-horizon.interface';
import { ReconciliationService } from '../src/blockchain/stellar/reconciliation.service';
import { StellarClientService } from '../src/blockchain/stellar/stellar-client.service';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/setup-app';

describe('Async Horizon reconciliation workers and notification delivery (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let stellarClient: StellarClientService;
  let reconciliationService: ReconciliationService;
  let horizonSpy: jest.SpiedFunction<StellarClientService['getTransactionWithPayments']>;

  const createdUserIds: string[] = [];
  const createdAssetIds: string[] = [];
  const password = 'correct-horse-battery-staple';

  let userAToken: string;
  let userAId: string;
  let userBToken: string;
  let verifiedWalletAId: string;
  let assetId: string;
  let assetSymbol: string;
  let assetIssuer: string;

  const keypairA = Keypair.random();
  const destinationKeypair = Keypair.random();
  const otherDestinationKeypair = Keypair.random();

  const previousWorkerEnv: Record<string, string | undefined> = {};

  const uniqueHash = (label: string): string =>
    createHash('sha256').update(`${label}-${Date.now()}-${Math.random()}`).digest('hex');

  const waitFor = async <T>(
    probe: () => Promise<T | null | undefined | false>,
    description: string,
    timeoutMs = 15000,
  ): Promise<T> => {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      const value = await probe();
      if (value) {
        return value;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`Timed out waiting for ${description}`);
  };

  const registerAndLogin = async (email: string, displayName: string) => {
    const registerResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/register')
      .send({ email, password, displayName })
      .expect(201);
    createdUserIds.push(registerResponse.body.data.id);

    const loginResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password })
      .expect(200);

    return {
      userId: registerResponse.body.data.id as string,
      token: loginResponse.body.data.accessToken as string,
    };
  };

  const registerAndVerifyWallet = async (token: string, keypair: Keypair) => {
    const registerResponse = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${token}`)
      .send({ address: keypair.publicKey(), label: 'Async worker wallet' })
      .expect(201);
    const walletId = registerResponse.body.data.id as string;

    const challengeResponse = await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/challenge`)
      .set('Authorization', `Bearer ${token}`)
      .expect(201);
    const message = challengeResponse.body.data.message as string;
    const signature = Buffer.from(keypair.signMessage(message)).toString('base64');

    await request(app.getHttpServer())
      .post(`/api/v1/wallets/${walletId}/verify`)
      .set('Authorization', `Bearer ${token}`)
      .send({ challengeId: challengeResponse.body.data.challengeId, signature })
      .expect(200);

    return walletId;
  };

  const buildHorizonDetails = (
    hash: string,
    paymentOverrides: Partial<StellarHorizonTransactionDetails['payments'][number]> = {},
    txSuccessful = true,
  ): StellarHorizonTransactionDetails => ({
    transaction: {
      hash,
      successful: txSuccessful,
      sourceAccount: keypairA.publicKey(),
      ledger: 456,
      createdAt: '2026-12-16T00:00:00Z',
    },
    payments: [
      {
        id: `op-${hash.slice(0, 8)}`,
        transactionHash: hash,
        transactionSuccessful: true,
        sourceAccount: keypairA.publicKey(),
        from: keypairA.publicKey(),
        to: destinationKeypair.publicKey(),
        assetType: 'credit_alphanum12',
        assetCode: assetSymbol,
        assetIssuer,
        amount: '10.0000000',
        createdAt: '2026-12-16T00:00:00Z',
        ...paymentOverrides,
      },
    ],
  });

  beforeAll(async () => {
    const workerEnv = {
      RECONCILIATION_MAX_ATTEMPTS: '4',
      RECONCILIATION_BACKOFF_MS: '150',
      NOTIFICATION_MAX_ATTEMPTS: '3',
      NOTIFICATION_BACKOFF_MS: '150',
    };
    for (const [key, value] of Object.entries(workerEnv)) {
      previousWorkerEnv[key] = process.env[key];
      process.env[key] = value;
    }

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    prisma = app.get(PrismaService);
    stellarClient = app.get(StellarClientService);
    reconciliationService = app.get(ReconciliationService);
    horizonSpy = jest.spyOn(stellarClient, 'getTransactionWithPayments');

    const userA = await registerAndLogin(
      `async-reconcile-a-${Date.now()}@example.com`,
      'Async User A',
    );
    userAId = userA.userId;
    userAToken = userA.token;

    const userB = await registerAndLogin(
      `async-reconcile-b-${Date.now()}@example.com`,
      'Async User B',
    );
    userBToken = userB.token;

    verifiedWalletAId = await registerAndVerifyWallet(userAToken, keypairA);

    assetSymbol = `ASY${Date.now().toString(36).toUpperCase().slice(-7)}`;
    assetIssuer = Keypair.random().publicKey();
    const asset = await prisma.asset.create({
      data: {
        symbol: assetSymbol,
        name: 'Async Worker Asset',
        assetType: AssetType.STELLAR_CREDIT,
        issuer: assetIssuer,
        network: 'testnet',
        decimals: 7,
        isActive: true,
      },
    });
    assetId = asset.id;
    createdAssetIds.push(asset.id);
  });

  beforeEach(() => {
    horizonSpy.mockReset();
  });

  afterAll(async () => {
    try {
      if (createdUserIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.notification.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.deposit.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.withdrawal.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      if (createdAssetIds.length > 0) {
        await prisma.asset.deleteMany({ where: { id: { in: createdAssetIds } } });
      }
    } finally {
      await app.close();
      for (const [key, value] of Object.entries(previousWorkerEnv)) {
        if (value === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = value;
        }
      }
    }
  });

  it('retries pending Horizon reconciliation, delivers one notification, and exposes notification endpoints', async () => {
    const depositResponse = await request(app.getHttpServer())
      .post('/api/v1/deposits')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        walletId: verifiedWalletAId,
        assetId,
        amount: '10',
      })
      .expect(201);
    const depositId = depositResponse.body.data.id as string;
    const depositHash = uniqueHash('async-deposit');

    let horizonAttempts = 0;
    horizonSpy.mockImplementation(async (hash) => {
      expect(hash).toBe(depositHash);
      horizonAttempts += 1;
      if (horizonAttempts === 1) {
        return null;
      }
      return buildHorizonDetails(depositHash, {
        to: keypairA.publicKey(),
        amount: '10.0000000',
      });
    });

    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${depositId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: depositHash })
      .expect(200);

    const confirmed = await waitFor(async () => {
      const deposit = await prisma.deposit.findUnique({ where: { id: depositId } });
      return deposit?.status === TransferStatus.CONFIRMED ? deposit : null;
    }, 'asynchronous deposit confirmation');
    expect(confirmed.failureReason).toBeNull();
    expect(confirmed.reconciledAt).not.toBeNull();
    expect(horizonAttempts).toBeGreaterThanOrEqual(2);

    const notification = await waitFor(async () => {
      const found = await prisma.notification.findFirst({
        where: {
          userId: userAId,
          dedupeKey: `reconciliation:deposit:${depositId}`,
        },
      });
      return found?.status === NotificationStatus.SENT ? found : null;
    }, 'deposit notification delivery');
    expect(notification.type).toBe('deposit.confirmed');
    expect(notification.deliveredAt).not.toBeNull();
    expect(notification.deliveryAttempts).toBe(1);
    expect(notification.metadata).toEqual(
      expect.objectContaining({
        resourceType: 'deposit',
        resourceId: depositId,
        outcome: 'CONFIRMED',
        stellarTxHash: depositHash,
      }),
    );

    const reconciledAudits = await prisma.auditLog.findMany({
      where: { userId: userAId, action: 'deposit.reconciled', entityId: depositId },
      orderBy: { createdAt: 'asc' },
    });
    expect(
      reconciledAudits.map((entry) => (entry.metadata as { outcome?: string })?.outcome),
    ).toEqual(expect.arrayContaining(['PENDING', 'CONFIRMED']));

    const callsBeforeIdempotencyCheck = horizonAttempts;
    const idempotentResult = await reconciliationService.reconcileResource('deposit', depositId);
    expect(idempotentResult.outcome).toBe('SKIPPED');
    expect(horizonAttempts).toBe(callsBeforeIdempotencyCheck);
    expect(
      await prisma.notification.count({
        where: { userId: userAId, dedupeKey: `reconciliation:deposit:${depositId}` },
      }),
    ).toBe(1);

    const listResponse = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(listResponse.body.data.some((item: { id: string }) => item.id === notification.id)).toBe(
      true,
    );

    const otherUserList = await request(app.getHttpServer())
      .get('/api/v1/notifications')
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(200);
    expect(
      otherUserList.body.data.some((item: { id: string }) => item.id === notification.id),
    ).toBe(false);

    await request(app.getHttpServer())
      .get(`/api/v1/notifications/${notification.id}`)
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(404);
    await request(app.getHttpServer())
      .post(`/api/v1/notifications/${notification.id}/read`)
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(404);

    const read = await request(app.getHttpServer())
      .post(`/api/v1/notifications/${notification.id}/read`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(read.body.data.status).toBe(NotificationStatus.READ);
    expect(read.body.data.readAt).not.toBeNull();

    const repeatedRead = await request(app.getHttpServer())
      .post(`/api/v1/notifications/${notification.id}/read`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(repeatedRead.body.data.status).toBe(NotificationStatus.READ);

    const readAudit = await prisma.auditLog.findFirst({
      where: {
        userId: userAId,
        action: 'notification.read',
        entityId: notification.id,
      },
    });
    expect(readAudit).not.toBeNull();
  });

  it('retries transient Horizon failures for transactions and delivers confirmed notifications', async () => {
    const transactionResponse = await request(app.getHttpServer())
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        type: 'TRANSFER',
        amount: '5',
        assetSymbol,
        walletId: verifiedWalletAId,
        destinationAccount: destinationKeypair.publicKey(),
      })
      .expect(201);
    const transactionId = transactionResponse.body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/transactions/${transactionId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(200);

    const txHash = uniqueHash('async-transaction');
    let horizonAttempts = 0;
    horizonSpy.mockImplementation(async (hash) => {
      expect(hash).toBe(txHash);
      horizonAttempts += 1;
      if (horizonAttempts === 1) {
        throw new ServiceUnavailableException('Stellar Horizon is currently unavailable');
      }
      return buildHorizonDetails(txHash, {
        from: keypairA.publicKey(),
        to: destinationKeypair.publicKey(),
        amount: '5.0000000',
      });
    });

    await request(app.getHttpServer())
      .post(`/api/v1/transactions/${transactionId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: txHash })
      .expect(200);

    const confirmed = await waitFor(async () => {
      const transaction = await prisma.transaction.findUnique({
        where: { id: transactionId },
      });
      return transaction?.status === TransactionStatus.CONFIRMED ? transaction : null;
    }, 'asynchronous transaction confirmation after transient failure');
    expect(confirmed.failureReason).toBeNull();
    expect(horizonAttempts).toBeGreaterThanOrEqual(2);

    const notification = await waitFor(async () => {
      const found = await prisma.notification.findFirst({
        where: {
          userId: userAId,
          dedupeKey: `reconciliation:transaction:${transactionId}`,
        },
      });
      return found?.status === NotificationStatus.SENT ? found : null;
    }, 'transaction notification delivery');
    expect(notification.type).toBe('transaction.confirmed');
    expect(notification.title).toBe('Transaction confirmed');
  });

  it('delivers failed reconciliation notifications for non-matching payments', async () => {
    const withdrawalResponse = await request(app.getHttpServer())
      .post('/api/v1/withdrawals')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        walletId: verifiedWalletAId,
        assetId,
        amount: '3',
        destinationAddress: destinationKeypair.publicKey(),
      })
      .expect(201);
    const withdrawalId = withdrawalResponse.body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(200);

    const withdrawalHash = uniqueHash('async-withdrawal-fail');
    horizonSpy.mockImplementation(async (hash) =>
      buildHorizonDetails(hash, {
        from: keypairA.publicKey(),
        to: otherDestinationKeypair.publicKey(),
        amount: '3.0000000',
      }),
    );

    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: withdrawalHash })
      .expect(200);

    const failed = await waitFor(async () => {
      const withdrawal = await prisma.withdrawal.findUnique({
        where: { id: withdrawalId },
      });
      return withdrawal?.status === TransferStatus.FAILED ? withdrawal : null;
    }, 'asynchronous withdrawal failure');
    expect(failed.failureReason).toBe('No matching payment operation found in Stellar transaction');

    const notification = await waitFor(async () => {
      const found = await prisma.notification.findFirst({
        where: {
          userId: userAId,
          dedupeKey: `reconciliation:withdrawal:${withdrawalId}`,
        },
      });
      return found?.status === NotificationStatus.SENT ? found : null;
    }, 'failed withdrawal notification delivery');
    expect(notification.type).toBe('withdrawal.failed');
    expect(notification.title).toBe('Withdrawal failed');
    expect(notification.body).toContain('No matching payment operation found');
    expect(notification.metadata).toEqual(
      expect.objectContaining({
        outcome: 'FAILED',
        failureReason: 'No matching payment operation found in Stellar transaction',
      }),
    );
  });
});
