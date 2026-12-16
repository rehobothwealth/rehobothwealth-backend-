import { ComplianceCheckStatus } from '@prisma/client';

export const COMPLIANCE_CHECK_TYPES = [
  'KYC',
  'KYB',
  'SANCTIONS_SCREENING',
  'TRANSACTION_REVIEW',
  'MANUAL_REVIEW',
] as const;

export type ComplianceCheckType = (typeof COMPLIANCE_CHECK_TYPES)[number];

export const COMPLIANCE_ENTITY_TYPES = [
  'USER',
  'WALLET',
  'TRANSACTION',
  'DEPOSIT',
  'WITHDRAWAL',
  'VAULT',
  'PORTFOLIO',
] as const;

export type ComplianceEntityType = (typeof COMPLIANCE_ENTITY_TYPES)[number];

export const COMPLIANCE_REVIEW_STATUSES = [
  ComplianceCheckStatus.MANUAL_REVIEW,
  ComplianceCheckStatus.PASSED,
  ComplianceCheckStatus.FAILED,
] as const;

export type ComplianceReviewStatus = (typeof COMPLIANCE_REVIEW_STATUSES)[number];

export const COMPLIANCE_STATUS_TRANSITIONS: Record<
  ComplianceCheckStatus,
  readonly ComplianceReviewStatus[]
> = {
  [ComplianceCheckStatus.PENDING]: COMPLIANCE_REVIEW_STATUSES,
  [ComplianceCheckStatus.MANUAL_REVIEW]: [
    ComplianceCheckStatus.PASSED,
    ComplianceCheckStatus.FAILED,
  ],
  [ComplianceCheckStatus.PASSED]: [],
  [ComplianceCheckStatus.FAILED]: [],
};
