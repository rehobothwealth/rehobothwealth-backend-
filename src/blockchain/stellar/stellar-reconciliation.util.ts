import { Asset, Prisma } from '@prisma/client';
import { StellarHorizonPaymentOperation } from './interfaces/stellar-horizon.interface';

export interface PaymentExpectation {
  from?: string | null;
  to?: string | null;
  amount: Prisma.Decimal;
  asset?: Pick<Asset, 'symbol' | 'assetType' | 'issuer'>;
  assetSymbol?: string;
}

export function findMatchingPayment(
  payments: StellarHorizonPaymentOperation[],
  expectation: PaymentExpectation,
): StellarHorizonPaymentOperation | null {
  return (
    payments.find((payment) => {
      if (!payment.transactionSuccessful) {
        return false;
      }
      if (expectation.from && payment.from !== expectation.from) {
        return false;
      }
      if (expectation.to && payment.to !== expectation.to) {
        return false;
      }
      if (!matchesAsset(payment, expectation)) {
        return false;
      }
      try {
        return new Prisma.Decimal(payment.amount).eq(expectation.amount);
      } catch {
        return false;
      }
    }) ?? null
  );
}

function matchesAsset(
  payment: StellarHorizonPaymentOperation,
  expectation: PaymentExpectation,
): boolean {
  if (expectation.asset) {
    if (expectation.asset.assetType === 'NATIVE') {
      return payment.assetType === 'native';
    }
    if (payment.assetType === 'native' || !expectation.asset.issuer) {
      return false;
    }
    return (
      (payment.assetCode ?? '').toUpperCase() === expectation.asset.symbol.toUpperCase() &&
      payment.assetIssuer === expectation.asset.issuer
    );
  }

  const symbol = expectation.assetSymbol?.trim().toUpperCase();
  if (!symbol) {
    return false;
  }
  if (symbol === 'XLM' || symbol === 'NATIVE') {
    return payment.assetType === 'native';
  }
  return payment.assetType !== 'native' && (payment.assetCode ?? '').toUpperCase() === symbol;
}
