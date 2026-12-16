import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsObject, IsOptional, IsUUID } from 'class-validator';
import {
  COMPLIANCE_CHECK_TYPES,
  COMPLIANCE_ENTITY_TYPES,
  ComplianceCheckType,
  ComplianceEntityType,
} from '../compliance.constants';

export class CreateComplianceCaseDto {
  @ApiProperty({ enum: [...COMPLIANCE_CHECK_TYPES], example: 'KYC' })
  @IsIn([...COMPLIANCE_CHECK_TYPES])
  checkType!: ComplianceCheckType;

  @ApiPropertyOptional({
    enum: [...COMPLIANCE_ENTITY_TYPES],
    default: 'USER',
    description: 'Entity the case is about (defaults to the authenticated user)',
  })
  @IsOptional()
  @IsIn([...COMPLIANCE_ENTITY_TYPES])
  entityType?: ComplianceEntityType;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Owned entity identifier. Required for entity types other than USER; defaults to the authenticated user for USER.',
  })
  @IsOptional()
  @IsUUID()
  entityId?: string;

  @ApiPropertyOptional({
    description: 'Non-sensitive JSON case details (no private keys, seeds, or passwords)',
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  details?: Record<string, unknown>;
}
