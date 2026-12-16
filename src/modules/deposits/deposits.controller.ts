import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SubmitStellarTxDto } from '../../common/dto/submit-stellar-tx.dto';
import { AppRequest, AuthenticatedUser } from '../../common/interfaces/app-request.interface';
import { getAuditContext } from '../../common/utils/audit-context.util';
import { DepositsService } from './deposits.service';
import { CreateDepositDto } from './dto/create-deposit.dto';

@ApiTags('deposits')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('deposits')
export class DepositsController {
  constructor(private readonly depositsService: DepositsService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a pending deposit intent for the authenticated user',
    description:
      'Validates ownership, verified wallet, active configured-network asset, deterministic risk policy and optional owned vault. No on-chain submission occurs.',
  })
  @ApiCreatedResponse({ description: 'Pending deposit recorded' })
  @ApiBadRequestResponse({ description: 'Invalid payload, wallet or asset' })
  @ApiNotFoundResponse({ description: 'Wallet, asset or vault not found for the user' })
  @ApiUnprocessableEntityResponse({ description: 'Rejected by deterministic risk policy' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateDepositDto,
    @Req() req: AppRequest,
  ) {
    return this.depositsService.create(user.id, dto, getAuditContext(req));
  }

  @Get()
  @ApiOperation({ summary: 'List the authenticated user’s deposits' })
  @ApiOkResponse({ description: 'Deposits owned by the authenticated user' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.depositsService.listForUser(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of the authenticated user’s deposits' })
  @ApiParam({ name: 'id', description: 'Deposit UUID' })
  @ApiOkResponse({ description: 'Deposit owned by the authenticated user' })
  @ApiNotFoundResponse({ description: 'Deposit not found for the authenticated user' })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.depositsService.findForUser(user.id, id);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a pending deposit' })
  @ApiParam({ name: 'id', description: 'Deposit UUID' })
  @ApiOkResponse({ description: 'Deposit cancelled' })
  @ApiNotFoundResponse({ description: 'Deposit not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only pending deposits can be cancelled' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.depositsService.cancel(user.id, id, getAuditContext(req));
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Attach a client-submitted Stellar transaction hash to a pending deposit',
    description:
      'The backend does not build, sign, or submit Stellar transactions. Confirmation requires Horizon reconciliation.',
  })
  @ApiParam({ name: 'id', description: 'Deposit UUID' })
  @ApiOkResponse({ description: 'Deposit marked submitted' })
  @ApiBadRequestResponse({ description: 'Invalid Stellar transaction hash' })
  @ApiNotFoundResponse({ description: 'Deposit not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only pending deposits can be submitted or hash in use' })
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitStellarTxDto,
    @Req() req: AppRequest,
  ) {
    return this.depositsService.submit(user.id, id, dto, getAuditContext(req));
  }

  @Post(':id/reconcile')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reconcile a submitted deposit against Stellar Horizon',
    description:
      'Verifies transaction success and a matching incoming payment operation to the owned wallet address.',
  })
  @ApiParam({ name: 'id', description: 'Deposit UUID' })
  @ApiOkResponse({ description: 'Deposit reconciliation result' })
  @ApiNotFoundResponse({ description: 'Deposit not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only submitted deposits can be reconciled' })
  @ApiUnprocessableEntityResponse({ description: 'Unprocessable result' })
  reconcile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.depositsService.reconcile(user.id, id, getAuditContext(req));
  }
}
