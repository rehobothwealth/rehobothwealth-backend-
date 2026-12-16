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
import { AuthorizeActionDto } from '../../common/dto/authorize-action.dto';
import { SubmitStellarTxDto } from '../../common/dto/submit-stellar-tx.dto';
import { AppRequest, AuthenticatedUser } from '../../common/interfaces/app-request.interface';
import { getAuditContext } from '../../common/utils/audit-context.util';
import { CreateWithdrawalDto } from './dto/create-withdrawal.dto';
import { WithdrawalsService } from './withdrawals.service';

@ApiTags('withdrawals')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('withdrawals')
export class WithdrawalsController {
  constructor(private readonly withdrawalsService: WithdrawalsService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a pending withdrawal intent for the authenticated user',
    description:
      'Validates ownership, verified wallet, active configured-network asset, destination public key and optional owned vault. Withdrawals must be explicitly authorized before submission.',
  })
  @ApiCreatedResponse({ description: 'Pending withdrawal recorded' })
  @ApiBadRequestResponse({ description: 'Invalid payload, wallet, asset or destination address' })
  @ApiNotFoundResponse({ description: 'Wallet, asset or vault not found for the user' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateWithdrawalDto,
    @Req() req: AppRequest,
  ) {
    return this.withdrawalsService.create(user.id, dto, getAuditContext(req));
  }

  @Get()
  @ApiOperation({ summary: 'List the authenticated user’s withdrawals' })
  @ApiOkResponse({ description: 'Withdrawals owned by the authenticated user' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.withdrawalsService.listForUser(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of the authenticated user’s withdrawals' })
  @ApiParam({ name: 'id', description: 'Withdrawal UUID' })
  @ApiOkResponse({ description: 'Withdrawal owned by the authenticated user' })
  @ApiNotFoundResponse({ description: 'Withdrawal not found for the authenticated user' })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.withdrawalsService.findForUser(user.id, id);
  }

  @Post(':id/authorize')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Explicitly authorize a pending withdrawal after deterministic risk evaluation',
    description:
      'Requires confirm=true. A denied risk decision returns 422 and leaves the withdrawal pending.',
  })
  @ApiParam({ name: 'id', description: 'Withdrawal UUID' })
  @ApiOkResponse({ description: 'Withdrawal authorized' })
  @ApiBadRequestResponse({ description: 'Missing explicit confirmation' })
  @ApiNotFoundResponse({ description: 'Withdrawal not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only pending withdrawals can be authorized' })
  @ApiUnprocessableEntityResponse({ description: 'Rejected by deterministic risk policy' })
  authorize(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AuthorizeActionDto,
    @Req() req: AppRequest,
  ) {
    return this.withdrawalsService.authorize(user.id, id, dto, getAuditContext(req));
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Attach a client-submitted Stellar transaction hash to an authorized withdrawal',
    description:
      'The backend does not build, sign, or submit Stellar transactions. Confirmation requires Horizon reconciliation.',
  })
  @ApiParam({ name: 'id', description: 'Withdrawal UUID' })
  @ApiOkResponse({ description: 'Withdrawal marked submitted' })
  @ApiBadRequestResponse({ description: 'Invalid Stellar transaction hash' })
  @ApiNotFoundResponse({ description: 'Withdrawal not found for the authenticated user' })
  @ApiConflictResponse({
    description: 'Only authorized withdrawals can be submitted or hash in use',
  })
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitStellarTxDto,
    @Req() req: AppRequest,
  ) {
    return this.withdrawalsService.submit(user.id, id, dto, getAuditContext(req));
  }

  @Post(':id/reconcile')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reconcile a submitted withdrawal against Stellar Horizon',
    description:
      'Verifies transaction success and a matching outbound payment operation from the owned wallet to the destination address.',
  })
  @ApiParam({ name: 'id', description: 'Withdrawal UUID' })
  @ApiOkResponse({ description: 'Withdrawal reconciliation result' })
  @ApiNotFoundResponse({ description: 'Withdrawal not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only submitted withdrawals can be reconciled' })
  @ApiUnprocessableEntityResponse({ description: 'Unprocessable result' })
  reconcile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.withdrawalsService.reconcile(user.id, id, getAuditContext(req));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a pending or authorized withdrawal' })
  @ApiParam({ name: 'id', description: 'Withdrawal UUID' })
  @ApiOkResponse({ description: 'Withdrawal cancelled' })
  @ApiNotFoundResponse({ description: 'Withdrawal not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only pending or authorized withdrawals can be cancelled' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.withdrawalsService.cancel(user.id, id, getAuditContext(req));
  }
}
