import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional } from 'class-validator';
import { COMPLIANCE_REVIEW_STATUSES, ComplianceReviewStatus } from '../compliance.constants';

export class ReviewComplianceCaseDto {
  @ApiProperty({
    enum: [...COMPLIANCE_REVIEW_STATUSES],
    description: 'New case status; final statuses (PASSED/FAILED) cannot be changed',
  })
  @IsIn([...COMPLIANCE_REVIEW_STATUSES])
  status!: ComplianceReviewStatus;

  @ApiPropertyOptional({
    description:
      'Optional non-sensitive JSON details merged into the stored case details during review',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  details?: Record<string, unknown>;
}
