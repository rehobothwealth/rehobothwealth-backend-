import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Keypair } from '@stellar/stellar-sdk';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { configureApp } from '../src/setup-app';

describe('Transactions and vaults (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;

  const createdUserIds: string[] = [];
  const createdStrategyIds: string[] = [];
  const password = 'correct-horse-battery-staple';

  let userAId: string;
  let userAToken: string;
  let userBToken: string;

  let verifiedWalletAId: string;
  let unverifiedWalletAId: string;
  let verifiedWalletBId: string;

  const verifiedKeypairA = Keypair.random();
  const unverifiedKeypairA = Keypair.random();
  const verifiedKeypairB = Keypair.random();
  const destinationKeypair = Keypair.random();
  const otherDestinationKeypair = Keypair.random();
  const strategyId = randomUUID();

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

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    prisma = app.get(PrismaService);

    const emailA = `tx-vaults-a-${Date.now()}@example.com`;
    const emailB = `tx-vaults-b-${Date.now()}@example.com`;

    const userA = await registerAndLogin(emailA, 'Tx User A');
    userAId = userA.userId;
    userAToken = userA.token;

    const userB = await registerAndLogin(emailB, 'Tx User B');
    userBToken = userB.token;

    verifiedWalletAId = await registerAndVerifyWallet(userAToken, verifiedKeypairA);
    verifiedWalletBId = await registerAndVerifyWallet(userBToken, verifiedKeypairB);

    const unverifiedResponse = await request(app.getHttpServer())
      .post('/api/v1/wallets')
      .set('Authorization', `Bearer ${userAToken}`)
      .send({ address: unverifiedKeypairA.publicKey(), label: 'Unverified' })
      .expect(201);
    unverifiedWalletAId = unverifiedResponse.body.data.id;

    await prisma.strategy.create({
      data: {
        id: strategyId,
        name: 'E2E Strategy',
        slug: `e2e-strategy-${Date.now()}`,
        category: 'test',
      },
    });
    createdStrategyIds.push(strategyId);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.auditLog.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (createdStrategyIds.length > 0) {
      await prisma.strategy.deleteMany({ where: { id: { in: createdStrategyIds } } });
    }
    await app.close();
  });

  describe('Transactions', () => {
    it('requires authentication and validates payloads', async () => {
      await request(app.getHttpServer()).get('/api/v1/transactions').expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ type: 'DEPOSIT', amount: '0', assetSymbol: 'XLM' })
        .expect(400)
        .expect((res) => {
          expect(res.body.message).toBe(
            'amount must be a positive decimal with up to 10 fractional digits',
          );
        });

      await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ type: 'DEPOSIT', amount: '1.12345678901', assetSymbol: 'XLM' })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'DEPOSIT',
          amount: '10',
          assetSymbol: 'XLM',
          destinationAccount: 'not-a-stellar-key',
        })
        .expect(400)
        .expect((res) => {
          expect(res.body.message).toBe('destinationAccount must be a valid Stellar public key');
        });

      await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ type: 'DEPOSIT', amount: '10', assetSymbol: 'XLM', status: 'CONFIRMED' })
        .expect(400);

      await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'DEPOSIT',
          amount: '10',
          assetSymbol: 'XLM',
          stellarTxHash: 'fake-hash',
        })
        .expect(400);
    });

    it('enforces verified owned wallet and source account rules', async () => {
      await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'DEPOSIT',
          amount: '10',
          assetSymbol: 'XLM',
          walletId: unverifiedWalletAId,
        })
        .expect(400)
        .expect((res) => {
          expect(res.body.message).toBe('Wallet must be verified before it can be used');
        });

      await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'DEPOSIT',
          amount: '10',
          assetSymbol: 'XLM',
          walletId: verifiedWalletBId,
        })
        .expect(404)
        .expect((res) => {
          expect(res.body.message).toBe('Wallet not found');
        });

      await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'DEPOSIT',
          amount: '10',
          assetSymbol: 'XLM',
          walletId: verifiedWalletAId,
          sourceAccount: otherDestinationKeypair.publicKey(),
        })
        .expect(400)
        .expect((res) => {
          expect(res.body.message).toBe('sourceAccount must match the selected wallet');
        });

      await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'DEPOSIT',
          amount: '10',
          assetSymbol: 'XLM',
          sourceAccount: verifiedKeypairB.publicKey(),
        })
        .expect(400)
        .expect((res) => {
          expect(res.body.message).toBe(
            'sourceAccount must match a verified Stellar wallet owned by the user',
          );
        });

      const sourceAccountResponse = await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'TRANSFER',
          amount: '5',
          assetSymbol: 'xlm',
          sourceAccount: verifiedKeypairA.publicKey(),
        })
        .expect(201);

      expect(sourceAccountResponse.body.data).toMatchObject({
        walletId: verifiedWalletAId,
        sourceAccount: verifiedKeypairA.publicKey(),
        assetSymbol: 'XLM',
        status: 'PENDING',
      });
    });

    it('supports transaction CRUD with strict ownership isolation', async () => {
      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'DEPOSIT',
          amount: '100.5',
          assetSymbol: 'xlm',
          walletId: verifiedWalletAId,
          destinationAccount: destinationKeypair.publicKey(),
          memo: '  initial deposit  ',
          metadata: { note: 'e2e' },
        })
        .expect(201);

      expect(createResponse.body.data).toMatchObject({
        userId: userAId,
        walletId: verifiedWalletAId,
        type: 'DEPOSIT',
        status: 'PENDING',
        assetSymbol: 'XLM',
        sourceAccount: verifiedKeypairA.publicKey(),
        destinationAccount: destinationKeypair.publicKey(),
        memo: 'initial deposit',
        metadata: { note: 'e2e' },
        stellarTxHash: null,
      });
      expect(Number(createResponse.body.data.amount)).toBeCloseTo(100.5);
      const transactionId = createResponse.body.data.id as string;

      const listA = await request(app.getHttpServer())
        .get('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(200);
      expect(listA.body.data.map((tx: { id: string }) => tx.id)).toContain(transactionId);

      const listB = await request(app.getHttpServer())
        .get('/api/v1/transactions')
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(listB.body.data.find((tx: { id: string }) => tx.id === transactionId)).toBeUndefined();

      await request(app.getHttpServer())
        .get(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .patch(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .send({ amount: '1' })
        .expect(404);

      await request(app.getHttpServer())
        .delete(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(404);

      const updateResponse = await request(app.getHttpServer())
        .patch(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'WITHDRAWAL',
          amount: '250.25',
          assetSymbol: 'usdc',
          walletId: null,
          destinationAccount: otherDestinationKeypair.publicKey(),
          memo: null,
          metadata: null,
        })
        .expect(200);

      expect(updateResponse.body.data).toMatchObject({
        id: transactionId,
        userId: userAId,
        type: 'WITHDRAWAL',
        status: 'PENDING',
        assetSymbol: 'USDC',
        walletId: null,
        sourceAccount: null,
        destinationAccount: otherDestinationKeypair.publicKey(),
        memo: null,
        metadata: null,
      });
      expect(Number(updateResponse.body.data.amount)).toBeCloseTo(250.25);

      await request(app.getHttpServer())
        .patch(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ walletId: null, sourceAccount: verifiedKeypairA.publicKey() })
        .expect(400)
        .expect((res) => {
          expect(res.body.message).toBe('sourceAccount cannot be set when walletId is null');
        });

      const reattachResponse = await request(app.getHttpServer())
        .patch(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ walletId: verifiedWalletAId })
        .expect(200);
      expect(reattachResponse.body.data).toMatchObject({
        walletId: verifiedWalletAId,
        sourceAccount: verifiedKeypairA.publicKey(),
      });

      await request(app.getHttpServer())
        .patch(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ amount: '0' })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ walletId: unverifiedWalletAId })
        .expect(400);

      await request(app.getHttpServer())
        .patch(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ status: 'CONFIRMED' })
        .expect(400);

      const deleteResponse = await request(app.getHttpServer())
        .delete(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(200);
      expect(deleteResponse.body.data.id).toBe(transactionId);

      await request(app.getHttpServer())
        .get(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(404);

      for (const action of ['transaction.created', 'transaction.updated', 'transaction.deleted']) {
        const auditLog = await prisma.auditLog.findFirst({
          where: { userId: userAId, action, entityId: transactionId },
        });
        expect(auditLog).not.toBeNull();
      }
    });

    it('only allows updating or deleting pending transactions', async () => {
      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/transactions')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          type: 'TRANSFER',
          amount: '12.5',
          assetSymbol: 'XLM',
          destinationAccount: destinationKeypair.publicKey(),
        })
        .expect(201);
      expect(createResponse.body.data.walletId).toBeNull();
      expect(createResponse.body.data.sourceAccount).toBeNull();
      const transactionId = createResponse.body.data.id as string;

      await prisma.transaction.update({
        where: { id: transactionId },
        data: { status: 'SUBMITTED' },
      });

      await request(app.getHttpServer())
        .patch(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ amount: '13' })
        .expect(409)
        .expect((res) => {
          expect(res.body.message).toBe('Only pending transactions can be updated');
        });

      await request(app.getHttpServer())
        .delete(`/api/v1/transactions/${transactionId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(409)
        .expect((res) => {
          expect(res.body.message).toBe('Only pending transactions can be deleted');
        });
    });
  });

  describe('Vaults', () => {
    let portfolioAId: string;
    let portfolioBId: string;

    beforeAll(async () => {
      const portfolioA = await request(app.getHttpServer())
        .post('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'Vault Portfolio A' })
        .expect(201);
      portfolioAId = portfolioA.body.data.id as string;

      const portfolioB = await request(app.getHttpServer())
        .post('/api/v1/portfolios')
        .set('Authorization', `Bearer ${userBToken}`)
        .send({ name: 'Vault Portfolio B' })
        .expect(201);
      portfolioBId = portfolioB.body.data.id as string;
    });

    it('requires authentication and validates portfolio/strategy references', async () => {
      await request(app.getHttpServer()).get('/api/v1/vaults').expect(401);

      await request(app.getHttpServer())
        .post('/api/v1/vaults')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: '   ' })
        .expect(400)
        .expect((res) => {
          expect(res.body.message).toBe('Vault name must not be empty');
        });

      await request(app.getHttpServer())
        .post('/api/v1/vaults')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'Unknown portfolio', portfolioId: randomUUID() })
        .expect(404)
        .expect((res) => {
          expect(res.body.message).toBe('Portfolio not found');
        });

      await request(app.getHttpServer())
        .post('/api/v1/vaults')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'Unknown strategy', strategyId: randomUUID() })
        .expect(404)
        .expect((res) => {
          expect(res.body.message).toBe('Strategy not found');
        });

      await request(app.getHttpServer())
        .post('/api/v1/vaults')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'Other user portfolio', portfolioId: portfolioBId })
        .expect(404)
        .expect((res) => {
          expect(res.body.message).toBe('Portfolio not found');
        });
    });

    it('supports vault CRUD with ownership and link validation', async () => {
      const createResponse = await request(app.getHttpServer())
        .post('/api/v1/vaults')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          name: 'Core Vault',
          description: 'Main allocation vault',
          portfolioId: portfolioAId,
          strategyId,
        })
        .expect(201);

      expect(createResponse.body.data).toMatchObject({
        userId: userAId,
        name: 'Core Vault',
        description: 'Main allocation vault',
        portfolioId: portfolioAId,
        strategyId,
        status: 'ACTIVE',
      });
      const vaultId = createResponse.body.data.id as string;

      const minimalVault = await request(app.getHttpServer())
        .post('/api/v1/vaults')
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: 'Minimal Vault' })
        .expect(201);
      expect(minimalVault.body.data).toMatchObject({
        name: 'Minimal Vault',
        description: null,
        portfolioId: null,
        strategyId: null,
        status: 'ACTIVE',
      });
      const minimalVaultId = minimalVault.body.data.id as string;

      const listA = await request(app.getHttpServer())
        .get('/api/v1/vaults')
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(200);
      expect(listA.body.data.map((vault: { id: string }) => vault.id)).toEqual(
        expect.arrayContaining([vaultId, minimalVaultId]),
      );

      const listB = await request(app.getHttpServer())
        .get('/api/v1/vaults')
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(200);
      expect(listB.body.data.find((vault: { id: string }) => vault.id === vaultId)).toBeUndefined();

      await request(app.getHttpServer())
        .get(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .patch(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .send({ name: 'Hijacked' })
        .expect(404);

      await request(app.getHttpServer())
        .delete(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userBToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .patch(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ portfolioId: randomUUID() })
        .expect(404)
        .expect((res) => {
          expect(res.body.message).toBe('Portfolio not found');
        });

      await request(app.getHttpServer())
        .patch(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ strategyId: randomUUID() })
        .expect(404)
        .expect((res) => {
          expect(res.body.message).toBe('Strategy not found');
        });

      await request(app.getHttpServer())
        .patch(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ name: null })
        .expect(400)
        .expect((res) => {
          expect(res.body.message).toBe('Vault name must not be empty');
        });

      await request(app.getHttpServer())
        .patch(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({ status: 'INVALID_STATUS' })
        .expect(400);

      const updateResponse = await request(app.getHttpServer())
        .patch(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .send({
          name: 'Core Vault Updated',
          description: null,
          portfolioId: null,
          strategyId: null,
          status: 'PAUSED',
        })
        .expect(200);

      expect(updateResponse.body.data).toMatchObject({
        id: vaultId,
        userId: userAId,
        name: 'Core Vault Updated',
        description: null,
        portfolioId: null,
        strategyId: null,
        status: 'PAUSED',
      });

      const deleteResponse = await request(app.getHttpServer())
        .delete(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(200);
      expect(deleteResponse.body.data.id).toBe(vaultId);

      await request(app.getHttpServer())
        .get(`/api/v1/vaults/${vaultId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(404);

      await request(app.getHttpServer())
        .delete(`/api/v1/vaults/${minimalVaultId}`)
        .set('Authorization', `Bearer ${userAToken}`)
        .expect(200);

      for (const action of ['vault.created', 'vault.updated', 'vault.deleted']) {
        const auditLog = await prisma.auditLog.findFirst({
          where: { userId: userAId, action, entityId: vaultId },
        });
        expect(auditLog).not.toBeNull();
      }
    });
  });
});
