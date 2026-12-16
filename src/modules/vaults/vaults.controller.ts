import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AppRequest, AuthenticatedUser } from '../../common/interfaces/app-request.interface';
import { getAuditContext } from '../../common/utils/audit-context.util';
import { CreateVaultDto } from './dto/create-vault.dto';
import { UpdateVaultDto } from './dto/update-vault.dto';
import { VaultsService } from './vaults.service';

@ApiTags('vaults')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('vaults')
export class VaultsController {
  constructor(private readonly vaultsService: VaultsService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a vault for the authenticated user',
    description:
      'Optionally links an owned portfolio and an existing strategy. Soroban contract deployment is not implemented yet.',
  })
  @ApiCreatedResponse({ description: 'Vault created' })
  @ApiBadRequestResponse({ description: 'Invalid vault payload' })
  @ApiNotFoundResponse({ description: 'Portfolio or strategy not found' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateVaultDto,
    @Req() req: AppRequest,
  ) {
    return this.vaultsService.create(user.id, dto, getAuditContext(req));
  }

  @Get()
  @ApiOperation({ summary: 'List the authenticated user’s vaults' })
  @ApiOkResponse({ description: 'Vaults owned by the authenticated user' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.vaultsService.listForUser(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of the authenticated user’s vaults' })
  @ApiParam({ name: 'id', description: 'Vault UUID' })
  @ApiOkResponse({ description: 'Vault owned by the authenticated user' })
  @ApiNotFoundResponse({ description: 'Vault not found for the authenticated user' })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.vaultsService.findForUser(user.id, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update one of the authenticated user’s vaults' })
  @ApiParam({ name: 'id', description: 'Vault UUID' })
  @ApiOkResponse({ description: 'Vault updated' })
  @ApiBadRequestResponse({ description: 'Invalid vault payload' })
  @ApiNotFoundResponse({ description: 'Vault, portfolio, or strategy not found' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateVaultDto,
    @Req() req: AppRequest,
  ) {
    return this.vaultsService.update(user.id, id, dto, getAuditContext(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete one of the authenticated user’s vaults' })
  @ApiParam({ name: 'id', description: 'Vault UUID' })
  @ApiOkResponse({ description: 'Vault deleted' })
  @ApiNotFoundResponse({ description: 'Vault not found for the authenticated user' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.vaultsService.remove(user.id, id, getAuditContext(req));
  }
}
