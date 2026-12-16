import { ApiPropertyOptional } from '@nestjs/swagger';
import { StrategyStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class UpdateStrategyDto {
  @ApiPropertyOptional({ example: 'Stable Yield', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name?: string | null;

  @ApiPropertyOptional({
    example: 'stable-yield',
    maxLength: 100,
    description: 'Lowercase slug',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'slug must contain lowercase letters, numbers, and single hyphens',
  })
  slug?: string | null;

  @ApiPropertyOptional({ example: 'Low-volatility yield mandate', maxLength: 1000, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({ example: 'fixed-income', maxLength: 100, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string | null;

  @ApiPropertyOptional({ enum: StrategyStatus })
  @IsOptional()
  @IsEnum(StrategyStatus)
  status?: StrategyStatus;
}
