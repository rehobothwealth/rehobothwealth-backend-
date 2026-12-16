import { createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AssetType, UserRole } from '@prisma/client';
import { Keypair } from '@stellar/stellar-sdk';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { StellarClientService } from '../src/blockchain/stellar/stellar-client.service';
import { ReconciliationQueueService } from '../src/blockchain/stellar/reconciliation-queue.service';
import { StellarHorizonTransactionDetails } from '../src/blockchain/stellar/interfaces/stellar-horizon.interface';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/setup-app';

describe('Deposits, withdrawals, risk policy and transaction lifecycle (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let stellarClient: StellarClientService;
  let horizonSpy: jest.SpiedFunction<StellarClientService['getTransactionWithPayments']>;

  const createdUserIds: string[] = [];
  const createdAssetIds: string[] = [];
  const createdRiskLimitIds: string[] = [];
  const password = 'correct-horse-battery-staple';

  let adminToken: string;
  let userAToken: string;
  let userBToken: string;
  let userAId: string;
  let userBId: string;

  let verifiedWalletAId: string;
  let verifiedWalletBId: string;
  let unverifiedWalletAId: string;
  let vaultAId: string;
  let vaultBId: string;

  let assetId: string;
  let assetSymbol: string;
  let assetIssuer: string;

  const verifiedKeypairA = Keypair.random();
  const verifiedKeypairB = Keypair.random();
  const unverifiedKeypairA = Keypair.random();
  const destinationKeypair = Keypair.random();
  const otherDestinationKeypair = Keypair.random();

  const uniqueHash = (label: string): string =>
    createHash('sha256').update(`${label}-${Date.now()}-${Math.random()}`).digest('hex');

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
      email,
    };
  };

  const registerAndVerifyWallet = async (token: string, keypair: Keypair) => {
    const registerResponse = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${token}`)
      .send({ address: keypair.publicKey(), label: 'Verified' })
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
      sourceAccount: verifiedKeypairA.publicKey(),
      ledger: 123,
      createdAt: '2026-12-15T00:00:00Z',
    },
    payments: [
      {
        id: `op-${hash.slice(0, 8)}`,
        transactionHash: hash,
        transactionSuccessful: true,
        sourceAccount: verifiedKeypairA.publicKey(),
        from: verifiedKeypairA.publicKey(),
        to: destinationKeypair.publicKey(),
        assetType: 'credit_alphanum12',
        assetCode: assetSymbol,
        assetIssuer,
        amount: '10.0000000',
        createdAt: '2026-12-15T00:00:00Z',
        ...paymentOverrides,
      },
    ],
  });

  const createDeposit = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/v1/deposits')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const createWithdrawal = (token: string, body: Record<string, unknown>) =>
    request(app.getHttpServer())
      .post('/api/v1/withdrawals')
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);
    stellarClient = app.get(StellarClientService);
    horizonSpy = jest.spyOn(stellarClient, 'getTransactionWithPayments');
    const reconciliationQueue = app.get(ReconciliationQueueService);
    jest.spyOn(reconciliationQueue, 'enqueueReconciliation').mockResolvedValue(undefined);

    const admin = await registerAndLogin(`deposits-admin-${Date.now()}@example.com`, 'Risk Admin');
    await prisma.user.update({
      where: { id: admin.userId },
      data: { role: UserRole.ADMIN },
    });
    const adminLogin = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: admin.email, password })
      .expect(200);
    adminToken = adminLogin.body.data.accessToken;

    const userA = await registerAndLogin(`deposits-a-${Date.now()}@example.com`, 'Deposits User A');
    userAId = userA.userId;
    userAToken = userA.token;

    const userB = await registerAndLogin(`deposits-b-${Date.now()}@example.com`, 'Deposits User B');
    userBId = userB.userId;
    userBToken = userB.token;

    verifiedWalletAId = await registerAndVerifyWallet(userAToken, verifiedKeypairA);
    verifiedWalletBId = await registerAndVerifyWallet(userBToken, verifiedKeypairB);

    const unverifiedResponse = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ address: unverifiedKeypairA.publicKey(), label: 'Unverified' })
      .expect(201);
    unverifiedWalletAId = unverifiedResponse.body.data.id;

    const vaultAResponse = await request(app.getHttpServer())
      .post('/api/v1/vaults')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ name: 'Deposit Vault A' })
      .expect(201);
    vaultAId = vaultAResponse.body.data.id;

    const vaultBResponse = await request(app.getHttpServer())
      .post('/api/v1/vaults')
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ name: 'Deposit Vault B' })
      .expect(201);
    vaultBId = vaultBResponse.body.data.id;

    assetSymbol = `E2E${Date.now().toString(36).toUpperCase().slice(-6)}`;
    assetIssuer = Keypair.random().publicKey();
    const asset = await prisma.asset.create({
      data: {
        symbol: assetSymbol,
        name: 'E2E Credit Asset',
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
      if (createdRiskLimitIds.length > 0) {
        await prisma.riskLimit.deleteMany({ where: { id: { in: createdRiskLimitIds } } });
      }
      if (createdUserIds.length > 0) {
        await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.deposit.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.withdrawal.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.transaction.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.vault.deleteMany({ where: { userId: { in: createdUserIds } } });
        await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      if (createdAssetIds.length > 0) {
        await prisma.asset.deleteMany({ where: { id: { in: createdAssetIds } } });
      }
    } finally {
      await app.close();
    }
  });

  it('requires authentication and enforces deposit/withdrawal validation and ownership', async () => {
    await request(app.getHttpServer()).get('/api/v1/deposits').expect(401);
    await request(app.getHttpServer()).post('/api/v1/withdrawals').send({}).expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(403);

    await createDeposit(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      amount: '0',
    }).then((res) => {
      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        'amount must be a positive decimal with up to 10 fractional digits',
      );
    });

    await createDeposit(userAToken, {
      walletId: unverifiedWalletAId,
      assetId,
      amount: '10',
    }).then((res) => {
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Wallet must be verified before it can be used');
    });

    await createDeposit(userAToken, {
      walletId: verifiedWalletBId,
      assetId,
      amount: '10',
    }).then((res) => {
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Wallet not found');
    });

    await createDeposit(userAToken, {
      walletId: verifiedWalletAId,
      assetId: '00000000-0000-4000-8000-000000000000',
      amount: '10',
    }).then((res) => {
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Asset not found');
    });

    await createDeposit(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      vaultId: vaultBId,
      amount: '10',
    }).then((res) => {
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Vault not found');
    });

    await createWithdrawal(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      amount: '10',
      destinationAddress: 'not-a-stellar-address',
    }).then((res) => {
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('destinationAddress must be a valid Stellar public key');
    });

    await createWithdrawal(userAToken, {
      walletId: unverifiedWalletAId,
      assetId,
      amount: '10',
      destinationAddress: destinationKeypair.publicKey(),
    }).then((res) => {
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Wallet must be verified before it can be used');
    });

    await createWithdrawal(userAToken, {
      walletId: verifiedWalletBId,
      assetId,
      amount: '10',
      destinationAddress: destinationKeypair.publicKey(),
    }).then((res) => {
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Wallet not found');
    });
  });

  it('runs the deposit lifecycle and verifies Horizon reconciliation', async () => {
    const createResponse = await createDeposit(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      vaultId: vaultAId,
      amount: '10',
    }).expect(201);
    const depositId = createResponse.body.data.id as string;
    expect(createResponse.body.data.status).toBe('PENDING');
    expect(createResponse.body.data.stellarTxHash).toBeNull();
    expect(createResponse.body.data.riskDecision.decision).toBe('ALLOW');

    const createdAudit = await prisma.auditLog.findFirst({
      where: { userId: userAId, action: 'deposit.created', entityId: depositId },
    });
    expect(createdAudit).not.toBeNull();

    const listResponse = await request(app.getHttpServer())
      .get('/api/v1/deposits')
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(listResponse.body.data.some((item: { id: string }) => item.id === depositId)).toBe(true);

    await request(app.getHttpServer())
      .get(`/api/v1/deposits/${depositId}`)
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${depositId}/cancel`)
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${depositId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: 'not-a-hash' })
      .expect(400);

    const depositHash = uniqueHash('deposit-ok');
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/deposits/${depositId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: depositHash })
      .expect(200);
    expect(submitted.body.data.status).toBe('SUBMITTED');
    expect(submitted.body.data.stellarTxHash).toBe(depositHash);
    expect(submitted.body.data.submittedAt).not.toBeNull();

    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${depositId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: depositHash })
      .expect(409);

    const secondDeposit = await createDeposit(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      amount: '10',
    }).expect(201);
    const secondDepositId = secondDeposit.body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${secondDepositId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: depositHash })
      .expect(409)
      .expect((res) => {
        expect(res.body.message).toBe('Stellar transaction hash is already in use');
      });

    horizonSpy.mockResolvedValueOnce(null);
    const pendingReconcile = await request(app.getHttpServer())
      .post(`/api/v1/deposits/${depositId}/reconcile`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(pendingReconcile.body.data.status).toBe('SUBMITTED');
    expect(pendingReconcile.body.data.reconciledAt).not.toBeNull();
    expect(horizonSpy).toHaveBeenCalledWith(depositHash);

    const pendingAudit = await prisma.auditLog.findFirst({
      where: { userId: userAId, action: 'deposit.reconciled', entityId: depositId },
      orderBy: { createdAt: 'desc' },
    });
    expect(pendingAudit?.metadata).toEqual(
      expect.objectContaining({ outcome: 'PENDING', stellarTxHash: depositHash }),
    );

    horizonSpy.mockResolvedValueOnce(
      buildHorizonDetails(depositHash, {
        to: verifiedKeypairA.publicKey(),
        amount: '10.0000000',
      }),
    );
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/deposits/${depositId}/reconcile`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(confirmed.body.data.status).toBe('CONFIRMED');
    expect(confirmed.body.data.failureReason).toBeNull();
    expect(confirmed.body.data.reconciledAt).not.toBeNull();

    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${depositId}/reconcile`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(409);

    const secondHash = uniqueHash('deposit-mismatch');
    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${secondDepositId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: secondHash })
      .expect(200);
    horizonSpy.mockResolvedValueOnce(
      buildHorizonDetails(secondHash, {
        to: otherDestinationKeypair.publicKey(),
        amount: '10.0000000',
      }),
    );
    const failed = await request(app.getHttpServer())
      .post(`/api/v1/deposits/${secondDepositId}/reconcile`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(failed.body.data.status).toBe('FAILED');
    expect(failed.body.data.failureReason).toBe(
      'No matching payment operation found in Stellar transaction',
    );

    const cancelledDeposit = await createDeposit(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      amount: '3',
    }).expect(201);
    const cancelledDepositId = cancelledDeposit.body.data.id as string;
    const cancelled = await request(app.getHttpServer())
      .post(`/api/v1/deposits/${cancelledDepositId}/cancel`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(cancelled.body.data.status).toBe('CANCELLED');

    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${cancelledDepositId}/cancel`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(409);

    const submittedToCancel = await createDeposit(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      amount: '4',
    }).expect(201);
    const submittedToCancelId = submittedToCancel.body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${submittedToCancelId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: uniqueHash('deposit-cancel-submitted') })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/api/v1/deposits/${submittedToCancelId}/cancel`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(409);
  });

  it('runs the withdrawal lifecycle with explicit authorization and Horizon reconciliation', async () => {
    const createResponse = await createWithdrawal(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      vaultId: vaultAId,
      amount: '10',
      destinationAddress: destinationKeypair.publicKey(),
    }).expect(201);
    const withdrawalId = createResponse.body.data.id as string;
    expect(createResponse.body.data.status).toBe('PENDING');
    expect(createResponse.body.data.destinationAddress).toBe(destinationKeypair.publicKey());

    await request(app.getHttpServer())
      .get(`/api/v1/withdrawals/${withdrawalId}`)
      .set('Authorization', `Bearer ${userBToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: uniqueHash('withdrawal-early') })
      .expect(409);

    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({})
      .expect(400);

    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: false })
      .expect(400);

    const authorized = await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(200);
    expect(authorized.body.data.status).toBe('AUTHORIZED');
    expect(authorized.body.data.authorizedAt).not.toBeNull();
    expect(authorized.body.data.riskDecision.decision).toBe('ALLOW');

    const authorizedAudit = await prisma.auditLog.findFirst({
      where: { userId: userAId, action: 'withdrawal.authorized', entityId: withdrawalId },
    });
    expect(authorizedAudit).not.toBeNull();

    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(409);

    const withdrawalHash = uniqueHash('withdrawal-ok');
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: withdrawalHash })
      .expect(200);
    expect(submitted.body.data.status).toBe('SUBMITTED');
    expect(submitted.body.data.stellarTxHash).toBe(withdrawalHash);

    horizonSpy.mockResolvedValueOnce(null);
    const pendingReconcile = await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/reconcile`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(pendingReconcile.body.data.status).toBe('SUBMITTED');

    horizonSpy.mockResolvedValueOnce(
      buildHorizonDetails(withdrawalHash, {
        from: verifiedKeypairA.publicKey(),
        to: destinationKeypair.publicKey(),
        amount: '10.0000000',
      }),
    );
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/reconcile`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(confirmed.body.data.status).toBe('CONFIRMED');
    expect(confirmed.body.data.failureReason).toBeNull();
    expect(horizonSpy).toHaveBeenCalledWith(withdrawalHash);

    const mismatchWithdrawal = await createWithdrawal(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      amount: '10',
      destinationAddress: destinationKeypair.publicKey(),
    }).expect(201);
    const mismatchId = mismatchWithdrawal.body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${mismatchId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(200);
    const mismatchHash = uniqueHash('withdrawal-mismatch');
    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${mismatchId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: mismatchHash })
      .expect(200);
    horizonSpy.mockResolvedValueOnce(
      buildHorizonDetails(mismatchHash, {
        from: verifiedKeypairA.publicKey(),
        to: otherDestinationKeypair.publicKey(),
        amount: '10.0000000',
      }),
    );
    const failed = await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${mismatchId}/reconcile`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(failed.body.data.status).toBe('FAILED');
    expect(failed.body.data.failureReason).toBe(
      'No matching payment operation found in Stellar transaction',
    );

    const cancellable = await createWithdrawal(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      amount: '1',
      destinationAddress: destinationKeypair.publicKey(),
    }).expect(201);
    const cancellableId = cancellable.body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${cancellableId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(200);
    const cancelled = await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${cancellableId}/cancel`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(cancelled.body.data.status).toBe('CANCELLED');

    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${cancellableId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: uniqueHash('withdrawal-cancelled') })
      .expect(409);
  });

  it('enforces deterministic risk policy and admin risk-limit management', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        scope: 'GLOBAL',
        metric: 'MAX_WITHDRAWAL_AMOUNT',
        threshold: '5',
      })
      .expect(403);

    await request(app.getHttpServer())
      .post('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        scope: 'GLOBAL',
        metric: 'MAX_WITHDRAWAL_AMOUNT',
        threshold: '0',
      })
      .expect(400);

    await request(app.getHttpServer())
      .post('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        scope: 'USER',
        metric: 'MAX_WITHDRAWAL_AMOUNT',
        threshold: '5',
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('scopeId is required for USER risk limits');
      });

    await request(app.getHttpServer())
      .post('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        scope: 'GLOBAL',
        scopeId: userAId,
        metric: 'MAX_WITHDRAWAL_AMOUNT',
        threshold: '5',
      })
      .expect(400)
      .expect((res) => {
        expect(res.body.message).toBe('scopeId must not be set for GLOBAL risk limits');
      });

    const limitResponse = await request(app.getHttpServer())
      .post('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        scope: 'USER',
        scopeId: userAId,
        metric: 'MAX_WITHDRAWAL_AMOUNT',
        threshold: '5',
      })
      .expect(201);
    const limitId = limitResponse.body.data.id as string;
    createdRiskLimitIds.push(limitId);
    expect(limitResponse.body.data.threshold).toBe('5');

    const limitAudit = await prisma.auditLog.findFirst({
      where: { action: 'risk_limit.created', entityId: limitId },
    });
    expect(limitAudit).not.toBeNull();

    await request(app.getHttpServer())
      .post('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        scope: 'USER',
        scopeId: userAId,
        metric: 'MAX_WITHDRAWAL_AMOUNT',
        threshold: '10',
      })
      .expect(409);

    const withdrawal = await createWithdrawal(userAToken, {
      walletId: verifiedWalletAId,
      assetId,
      amount: '10',
      destinationAddress: destinationKeypair.publicKey(),
    }).expect(201);
    const withdrawalId = withdrawal.body.data.id as string;

    const rejected = await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(422);
    expect(rejected.body.message).toBe('Withdrawal rejected by deterministic risk policy');
    expect(rejected.body.details.reasons).toEqual([
      'WITHDRAWAL amount 10 exceeds MAX_WITHDRAWAL_AMOUNT limit 5',
    ]);
    expect(rejected.body.details.decision.allowed).toBe(false);

    const stored = await request(app.getHttpServer())
      .get(`/api/v1/withdrawals/${withdrawalId}`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(stored.body.data.status).toBe('PENDING');
    expect(stored.body.data.riskDecision.decision).toBe('DENY');

    const rejectionAudit = await prisma.auditLog.findFirst({
      where: { userId: userAId, action: 'withdrawal.risk_rejected', entityId: withdrawalId },
    });
    expect(rejectionAudit).not.toBeNull();

    const updatedLimit = await request(app.getHttpServer())
      .patch(`/api/v1/risk/limits/${limitId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ threshold: '20' })
      .expect(200);
    expect(updatedLimit.body.data.threshold).toBe('20');

    const authorized = await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${withdrawalId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(200);
    expect(authorized.body.data.status).toBe('AUTHORIZED');

    const dailyLimitResponse = await request(app.getHttpServer())
      .post('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        scope: 'USER',
        scopeId: userBId,
        metric: 'MAX_DAILY_WITHDRAWAL_AMOUNT',
        threshold: '15',
      })
      .expect(201);
    const dailyLimitId = dailyLimitResponse.body.data.id as string;
    createdRiskLimitIds.push(dailyLimitId);

    const firstB = await createWithdrawal(userBToken, {
      walletId: verifiedWalletBId,
      assetId,
      amount: '10',
      destinationAddress: destinationKeypair.publicKey(),
    }).expect(201);
    const firstBId = firstB.body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${firstBId}/authorize`)
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ confirm: true })
      .expect(200);

    const secondB = await createWithdrawal(userBToken, {
      walletId: verifiedWalletBId,
      assetId,
      amount: '10',
      destinationAddress: destinationKeypair.publicKey(),
    }).expect(201);
    const secondBId = secondB.body.data.id as string;
    const dailyRejected = await request(app.getHttpServer())
      .post(`/api/v1/withdrawals/${secondBId}/authorize`)
      .set('Authorization', `Bearer ${userBToken}`)
      .send({ confirm: true })
      .expect(422);
    expect(dailyRejected.body.details.reasons).toEqual([
      'Daily withdrawal amount 20 exceeds MAX_DAILY_WITHDRAWAL_AMOUNT limit 15',
    ]);

    const listLimits = await request(app.getHttpServer())
      .get('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(listLimits.body.data.some((item: { id: string }) => item.id === limitId)).toBe(true);

    const fetchedLimit = await request(app.getHttpServer())
      .get(`/api/v1/risk/limits/${limitId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(fetchedLimit.body.data.id).toBe(limitId);

    await request(app.getHttpServer())
      .delete(`/api/v1/risk/limits/${limitId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/api/v1/risk/limits/${dailyLimitId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .get(`/api/v1/risk/limits/${limitId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('enforces transaction authorization, risk policy, submission and reconciliation', async () => {
    const createResponse = await request(app.getHttpServer())
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        type: 'TRANSFER',
        amount: '7',
        assetSymbol,
        walletId: verifiedWalletAId,
        destinationAccount: destinationKeypair.publicKey(),
      })
      .expect(201);
    const transactionId = createResponse.body.data.id as string;

    await request(app.getHttpServer())
      .post(`/api/v1/transactions/${transactionId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({})
      .expect(400);

    const authorized = await request(app.getHttpServer())
      .post(`/api/v1/transactions/${transactionId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(200);
    expect(authorized.body.data.status).toBe('AUTHORIZED');
    expect(authorized.body.data.authorizedAt).not.toBeNull();
    expect(authorized.body.data.riskDecision.decision).toBe('ALLOW');

    await request(app.getHttpServer())
      .patch(`/api/v1/transactions/${transactionId}`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ amount: '8' })
      .expect(409);

    await request(app.getHttpServer())
      .post(`/api/v1/transactions/${transactionId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(409);

    const txHash = uniqueHash('transaction-ok');
    const submitted = await request(app.getHttpServer())
      .post(`/api/v1/transactions/${transactionId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: txHash })
      .expect(200);
    expect(submitted.body.data.status).toBe('SUBMITTED');
    expect(submitted.body.data.stellarTxHash).toBe(txHash);

    horizonSpy.mockResolvedValueOnce(
      buildHorizonDetails(txHash, {
        from: verifiedKeypairA.publicKey(),
        to: destinationKeypair.publicKey(),
        amount: '7.0000000',
      }),
    );
    const confirmed = await request(app.getHttpServer())
      .post(`/api/v1/transactions/${transactionId}/reconcile`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(confirmed.body.data.status).toBe('CONFIRMED');
    expect(confirmed.body.data.failureReason).toBeNull();

    const txLimitResponse = await request(app.getHttpServer())
      .post('/api/v1/risk/limits')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        scope: 'USER',
        scopeId: userAId,
        metric: 'MAX_TRANSACTION_AMOUNT',
        threshold: '2',
      })
      .expect(201);
    createdRiskLimitIds.push(txLimitResponse.body.data.id);

    const rejectedTx = await request(app.getHttpServer())
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        type: 'DEPOSIT',
        amount: '5',
        assetSymbol,
        destinationAccount: destinationKeypair.publicKey(),
      })
      .expect(201);
    const rejectedTxId = rejectedTx.body.data.id as string;
    const rejected = await request(app.getHttpServer())
      .post(`/api/v1/transactions/${rejectedTxId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(422);
    expect(rejected.body.message).toBe('Transaction rejected by deterministic risk policy');
    expect(rejected.body.details.reasons).toEqual([
      'TRANSACTION amount 5 exceeds MAX_TRANSACTION_AMOUNT limit 2',
    ]);

    const rejectedAudit = await prisma.auditLog.findFirst({
      where: { userId: userAId, action: 'transaction.risk_rejected', entityId: rejectedTxId },
    });
    expect(rejectedAudit).not.toBeNull();

    const cancelled = await request(app.getHttpServer())
      .post(`/api/v1/transactions/${rejectedTxId}/cancel`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(cancelled.body.data.status).toBe('CANCELLED');

    await request(app.getHttpServer())
      .post(`/api/v1/transactions/${rejectedTxId}/cancel`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(409);

    const authorizedToCancel = await request(app.getHttpServer())
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        type: 'TRANSFER',
        amount: '1',
        assetSymbol,
        walletId: verifiedWalletAId,
        destinationAccount: destinationKeypair.publicKey(),
      })
      .expect(201);
    const authorizedToCancelId = authorizedToCancel.body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/transactions/${authorizedToCancelId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(200);
    const cancelledAuthorized = await request(app.getHttpServer())
      .post(`/api/v1/transactions/${authorizedToCancelId}/cancel`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(cancelledAuthorized.body.data.status).toBe('CANCELLED');

    const mismatchTx = await request(app.getHttpServer())
      .post('/api/v1/transactions')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({
        type: 'TRANSFER',
        amount: '1',
        assetSymbol,
        walletId: verifiedWalletAId,
        destinationAccount: destinationKeypair.publicKey(),
      })
      .expect(201);
    const mismatchTxId = mismatchTx.body.data.id as string;
    await request(app.getHttpServer())
      .post(`/api/v1/transactions/${mismatchTxId}/authorize`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ confirm: true })
      .expect(200);
    const mismatchTxHash = uniqueHash('transaction-mismatch');
    await request(app.getHttpServer())
      .post(`/api/v1/transactions/${mismatchTxId}/submit`)
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ stellarTxHash: mismatchTxHash })
      .expect(200);
    horizonSpy.mockResolvedValueOnce(
      buildHorizonDetails(mismatchTxHash, {
        from: verifiedKeypairA.publicKey(),
        to: otherDestinationKeypair.publicKey(),
        amount: '1.0000000',
      }),
    );
    const failed = await request(app.getHttpServer())
      .post(`/api/v1/transactions/${mismatchTxId}/reconcile`)
      .set('Authorization', `Bearer ${userAToken}`)
      .expect(200);
    expect(failed.body.data.status).toBe('FAILED');
    expect(failed.body.data.failureReason).toBe(
      'No matching payment operation found in Stellar transaction',
    );
  });
});
