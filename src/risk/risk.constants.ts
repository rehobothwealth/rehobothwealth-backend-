export enum RiskLimitScope {
  GLOBAL = 'GLOBAL',
  USER = 'USER',
}

export enum RiskMetric {
  MAX_TRANSACTION_AMOUNT = 'MAX_TRANSACTION_AMOUNT',
  MAX_DAILY_TRANSACTION_AMOUNT = 'MAX_DAILY_TRANSACTION_AMOUNT',
  MAX_WITHDRAWAL_AMOUNT = 'MAX_WITHDRAWAL_AMOUNT',
  MAX_DAILY_WITHDRAWAL_AMOUNT = 'MAX_DAILY_WITHDRAWAL_AMOUNT',
  MAX_DEPOSIT_AMOUNT = 'MAX_DEPOSIT_AMOUNT',
  MAX_DAILY_DEPOSIT_AMOUNT = 'MAX_DAILY_DEPOSIT_AMOUNT',
}

export type RiskEvaluationKind = 'TRANSACTION' | 'WITHDRAWAL' | 'DEPOSIT';

export interface RiskLimitSource {
  scope: RiskLimitScope | 'ENV';
  scopeId: string | null;
  threshold: string;
}

export interface RiskCheck {
  metric: RiskMetric;
  window: 'PER_ACTION' | 'DAILY';
  observed: string;
  effectiveLimit: string;
  passed: boolean;
  sources: RiskLimitSource[];
}

export interface RiskDecision {
  decision: 'ALLOW' | 'DENY';
  allowed: boolean;
  reasons: string[];
  checks: RiskCheck[];
  evaluatedAt: string;
}
