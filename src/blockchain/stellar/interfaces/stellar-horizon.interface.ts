export interface StellarHorizonTransaction {
  hash: string;
  successful: boolean;
  sourceAccount: string;
  ledger: number | null;
  createdAt: string | null;
}

export interface StellarHorizonPaymentOperation {
  id: string;
  transactionHash: string;
  transactionSuccessful: boolean;
  sourceAccount: string;
  from: string;
  to: string;
  assetType: string;
  assetCode: string | null;
  assetIssuer: string | null;
  amount: string;
  createdAt: string;
}

export interface StellarHorizonTransactionDetails {
  transaction: StellarHorizonTransaction;
  payments: StellarHorizonPaymentOperation[];
}
