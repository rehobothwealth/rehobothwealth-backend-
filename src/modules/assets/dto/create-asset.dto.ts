import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AssetType } from '@prisma/client';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateAssetDto {
  @ApiProperty({ example: 'USDC', minLength: 1, maxLength: 12 })
  @IsString()
  @Length(1, 12)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'symbol must be alphanumeric' })
  symbol!: string;

  @ApiProperty({ example: 'USD Coin', maxLength: 100 })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @ApiProperty({ enum: AssetType, example: AssetType.STELLAR_CREDIT })
  @IsEnum(AssetType)
  assetType!: AssetType;

  @ApiPropertyOptional({
    description: 'Stellar issuer public key (required for STELLAR_CREDIT, forbidden for NATIVE)',
    example: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  })
  @IsOptional()
  @IsString()
  @MaxLength(56)
  issuer?: string;

  @ApiPropertyOptional({ description: 'Soroban contract address, when applicable' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  contractAddress?: string;

  @ApiPropertyOptional({ example: 'testnet', default: 'testnet' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(32)
  network?: string;

  @ApiPropertyOptional({ example: 7, default: 7, minimum: 0, maximum: 18 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(18)
  decimals?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
