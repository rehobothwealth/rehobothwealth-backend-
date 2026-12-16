import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class WalletAuthChallengeDto {
  @ApiProperty({
    description: 'Stellar Ed25519 public key (G...)',
    example: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  address!: string;
}
