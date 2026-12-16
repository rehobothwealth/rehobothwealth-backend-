import { ApiPropertyOptional } from '@nestjs/swagger';
import { ComplianceCheckStatus } from '@prisma/client';
import { IsEnum, IsIn, IsOptional } from 'class-validator';
import {
  COMPLIANCE_CHECK_TYPES,
  COMPLIANCE_ENTITY_TYPES,
  ComplianceCheckType,
  ComplianceEntityType,
} from '../compliance.constants';

export class ListComplianceCasesQueryDto {
  @ApiPropertyOptional({ enum: ComplianceCheckStatus })
  @IsOptional()
  @IsEnum(ComplianceCheckStatus)
  status?: ComplianceCheckStatus;

  @ApiPropertyOptional({ enum: [...COMPLIANCE_CHECK_TYPES] })
  @IsOptional()
  @IsIn([...COMPLIANCE_CHECK_TYPES])
  checkType?: ComplianceCheckType;

  @ApiPropertyOptional({ enum: [...COMPLIANCE_ENTITY_TYPES] })
  @IsOptional()
  @IsIn([...COMPLIANCE_ENTITY_TYPES])
  entityType?: ComplianceEntityType;
}
