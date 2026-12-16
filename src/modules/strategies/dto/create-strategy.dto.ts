import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StrategyStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateStrategyDto {
  @ApiProperty({ example: 'Stable Yield', maxLength: 100 })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({
    example: 'stable-yield',
    maxLength: 100,
    description: 'Lowercase slug; generated from name when omitted',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'slug must contain lowercase letters, numbers, and single hyphens',
  })
  slug?: string;

  @ApiPropertyOptional({ example: 'Low-volatility yield mandate', maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({ example: 'fixed-income', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({ enum: StrategyStatus, default: StrategyStatus.DRAFT })
  @IsOptional()
  @IsEnum(StrategyStatus)
  status?: StrategyStatus;
}
