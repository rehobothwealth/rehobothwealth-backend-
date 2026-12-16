import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class WalletLoginDto {
  @ApiProperty({
    description: 'Stellar Ed25519 public key (G...)',
    example: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  address!: string;

  @ApiProperty({ description: 'Challenge ID returned by POST /auth/wallet/challenge' })
  @IsUUID()
  challengeId!: string;

  @ApiProperty({
    description: 'Base64-encoded 64-byte SEP-53 signature over the challenge message',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  signature!: string;

  @ApiPropertyOptional({
    description: 'Display name used only when creating a new wallet-only account',
    example: 'Stellar User',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  displayName?: string;
}
