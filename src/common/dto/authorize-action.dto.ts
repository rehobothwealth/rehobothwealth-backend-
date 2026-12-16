import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsBoolean } from 'class-validator';

export class AuthorizeActionDto {
  @ApiProperty({
    description: 'Must be true to explicitly authorize the action after risk evaluation',
    example: true,
  })
  @IsBoolean()
  @Equals(true, { message: 'confirm must be true to explicitly authorize this action' })
  confirm!: boolean;
}
