import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { AMOUNT_ERROR_MESSAGE, AMOUNT_PATTERN } from '../../common/constants/amount.constants';
import { RiskLimitScope, RiskMetric } from '../risk.constants';

export class UpdateRiskLimitDto {
  @ApiPropertyOptional({ enum: RiskLimitScope })
  @IsOptional()
  @IsEnum(RiskLimitScope)
  scope?: RiskLimitScope;

  @ApiPropertyOptional({
    description: 'User UUID for USER scope; null clears scopeId when changing to GLOBAL',
    format: 'uuid',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  scopeId?: string | null;

  @ApiPropertyOptional({ enum: RiskMetric })
  @IsOptional()
  @IsEnum(RiskMetric)
  metric?: RiskMetric;

  @ApiPropertyOptional({ example: '2500' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  @Matches(AMOUNT_PATTERN, { message: AMOUNT_ERROR_MESSAGE.replace('amount', 'threshold') })
  threshold?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}
