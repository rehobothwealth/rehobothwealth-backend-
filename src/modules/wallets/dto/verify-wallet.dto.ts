import { ApiProperty } from '@nestjs/swagger';
import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class VerifyWalletDto {
  @ApiProperty({ description: 'Challenge ID returned by the challenge endpoint' })
  @IsUUID()
  challengeId!: string;

  @ApiProperty({
    description: 'Base64-encoded 64-byte SEP-53 signature over the challenge message',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(256)
  signature!: string;
}
