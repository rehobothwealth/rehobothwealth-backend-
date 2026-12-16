import { registerAs } from '@nestjs/config';

export const riskConfig = registerAs('risk', () => ({
  maxTransactionAmount: process.env.RISK_MAX_TRANSACTION_AMOUNT ?? '100000',
  maxDailyTransactionAmount: process.env.RISK_MAX_DAILY_TRANSACTION_AMOUNT ?? '250000',
  maxWithdrawalAmount: process.env.RISK_MAX_WITHDRAWAL_AMOUNT ?? '50000',
  maxDailyWithdrawalAmount: process.env.RISK_MAX_DAILY_WITHDRAWAL_AMOUNT ?? '100000',
  maxDepositAmount: process.env.RISK_MAX_DEPOSIT_AMOUNT ?? '1000000',
  maxDailyDepositAmount: process.env.RISK_MAX_DAILY_DEPOSIT_AMOUNT ?? '5000000',
}));
