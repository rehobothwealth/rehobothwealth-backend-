import { Prisma } from '@prisma/client';
import { findMatchingPayment } from './stellar-reconciliation.util';
import { StellarHorizonPaymentOperation } from './interfaces/stellar-horizon.interface';

describe('findMatchingPayment', () => {
  const source = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const destination = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
  const issuer = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

  const payment = (
    overrides: Partial<StellarHorizonPaymentOperation> = {},
  ): StellarHorizonPaymentOperation => ({
    id: 'op-1',
    transactionHash: 'a'.repeat(64),
    transactionSuccessful: true,
    sourceAccount: source,
    from: source,
    to: destination,
    assetType: 'native',
    assetCode: null,
    assetIssuer: null,
    amount: '10.0000000',
    createdAt: '2026-01-01T00:00:00Z',
    ...overrides,
  });

  it('matches native payments by account direction and exact amount', () => {
    const match = findMatchingPayment([payment()], {
      from: source,
      to: destination,
      amount: new Prisma.Decimal('10'),
      assetSymbol: 'XLM',
    });
    expect(match?.id).toBe('op-1');
  });

  it('rejects wrong direction, unsuccessful operations, wrong amount or wrong asset', () => {
    const expectation = {
      from: source,
      to: destination,
      amount: new Prisma.Decimal('10'),
      assetSymbol: 'XLM',
    };
    expect(findMatchingPayment([payment({ to: 'GOTHER' })], expectation)).toBeNull();
    expect(
      findMatchingPayment([payment({ transactionSuccessful: false })], expectation),
    ).toBeNull();
    expect(findMatchingPayment([payment({ amount: '9.9999999' })], expectation)).toBeNull();
    expect(
      findMatchingPayment(
        [payment({ assetType: 'credit_alphanum4', assetCode: 'XLM' })],
        expectation,
      ),
    ).toBeNull();
  });

  it('matches catalog credit assets by symbol and issuer', () => {
    const creditPayment = payment({
      assetType: 'credit_alphanum4',
      assetCode: 'USDC',
      assetIssuer: issuer,
    });
    const asset = {
      symbol: 'USDC',
      assetType: 'STELLAR_CREDIT' as const,
      issuer,
    };
    expect(
      findMatchingPayment([creditPayment], {
        to: destination,
        amount: new Prisma.Decimal('10'),
        asset,
      })?.id,
    ).toBe('op-1');
    expect(
      findMatchingPayment([creditPayment], {
        to: destination,
        amount: new Prisma.Decimal('10'),
        asset: { ...asset, issuer: 'GDIFFERENTISSUER' },
      }),
    ).toBeNull();
  });

  it('does not confirm non-native catalog assets with a missing issuer', () => {
    const creditPayment = payment({
      assetType: 'credit_alphanum4',
      assetCode: 'RWA',
      assetIssuer: issuer,
    });
    expect(
      findMatchingPayment([creditPayment], {
        to: destination,
        amount: new Prisma.Decimal('10'),
        asset: { symbol: 'RWA', assetType: 'TOKENIZED_RWA', issuer: null },
      }),
    ).toBeNull();
  });
});
