import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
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
import { CreateTransactionDto } from './dto/create-transaction.dto';
import { UpdateTransactionDto } from './dto/update-transaction.dto';
import { TransactionsService } from './transactions.service';

@ApiTags('transactions')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactionsService: TransactionsService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a pending transaction intent for the authenticated user',
    description:
      'Client-supplied status and Stellar transaction hashes are not accepted. A pending intent must be explicitly authorized after deterministic risk evaluation before a client-submitted Stellar transaction hash can be reconciled.',
  })
  @ApiCreatedResponse({ description: 'Pending transaction recorded' })
  @ApiBadRequestResponse({ description: 'Invalid transaction payload or wallet/source account' })
  @ApiNotFoundResponse({ description: 'Referenced wallet not found for the authenticated user' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateTransactionDto,
    @Req() req: AppRequest,
  ) {
    return this.transactionsService.create(user.id, dto, getAuditContext(req));
  }

  @Get()
  @ApiOperation({ summary: 'List the authenticated user’s transactions' })
  @ApiOkResponse({ description: 'Transactions owned by the authenticated user' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.transactionsService.listForUser(user.id);
  }

  @Post(':id/authorize')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Explicitly authorize a pending transaction after deterministic risk evaluation',
    description:
      'Requires confirm=true. A denied risk decision returns 422 and leaves the transaction pending.',
  })
  @ApiParam({ name: 'id', description: 'Transaction UUID' })
  @ApiOkResponse({ description: 'Transaction authorized' })
  @ApiBadRequestResponse({ description: 'Missing explicit confirmation' })
  @ApiNotFoundResponse({ description: 'Transaction not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only pending transactions can be authorized' })
  @ApiUnprocessableEntityResponse({ description: 'Rejected by deterministic risk policy' })
  authorize(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AuthorizeActionDto,
    @Req() req: AppRequest,
  ) {
    return this.transactionsService.authorize(user.id, id, dto, getAuditContext(req));
  }

  @Post(':id/submit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Attach a client-submitted Stellar transaction hash to an authorized transaction',
    description:
      'The backend does not build, sign, or submit Stellar transactions. Clients sign locally and report the resulting hash; confirmation requires Horizon reconciliation.',
  })
  @ApiParam({ name: 'id', description: 'Transaction UUID' })
  @ApiOkResponse({ description: 'Transaction marked submitted' })
  @ApiBadRequestResponse({ description: 'Invalid Stellar transaction hash' })
  @ApiNotFoundResponse({ description: 'Transaction not found for the authenticated user' })
  @ApiConflictResponse({
    description: 'Only authorized transactions can be submitted or hash in use',
  })
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitStellarTxDto,
    @Req() req: AppRequest,
  ) {
    return this.transactionsService.submit(user.id, id, dto, getAuditContext(req));
  }

  @Post(':id/reconcile')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Reconcile a submitted transaction against Stellar Horizon',
    description:
      'Verifies transaction success and a matching payment operation on Horizon. Missing transactions remain submitted; unverifiable or unsuccessful transactions become failed.',
  })
  @ApiParam({ name: 'id', description: 'Transaction UUID' })
  @ApiOkResponse({ description: 'Transaction reconciliation result' })
  @ApiNotFoundResponse({ description: 'Transaction not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only submitted transactions can be reconciled' })
  @ApiUnprocessableEntityResponse({ description: 'Unprocessable result' })
  reconcile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.transactionsService.reconcile(user.id, id, getAuditContext(req));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a pending or authorized transaction' })
  @ApiParam({ name: 'id', description: 'Transaction UUID' })
  @ApiOkResponse({ description: 'Transaction cancelled' })
  @ApiNotFoundResponse({ description: 'Transaction not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only pending or authorized transactions can be cancelled' })
  cancel(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.transactionsService.cancel(user.id, id, getAuditContext(req));
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of the authenticated user’s transactions' })
  @ApiParam({ name: 'id', description: 'Transaction UUID' })
  @ApiOkResponse({ description: 'Transaction owned by the authenticated user' })
  @ApiNotFoundResponse({ description: 'Transaction not found for the authenticated user' })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.transactionsService.findForUser(user.id, id);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update one of the authenticated user’s pending transactions' })
  @ApiParam({ name: 'id', description: 'Transaction UUID' })
  @ApiOkResponse({ description: 'Pending transaction updated' })
  @ApiBadRequestResponse({ description: 'Invalid transaction payload or wallet/source account' })
  @ApiNotFoundResponse({ description: 'Transaction or wallet not found for the user' })
  @ApiConflictResponse({ description: 'Only pending transactions can be updated' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTransactionDto,
    @Req() req: AppRequest,
  ) {
    return this.transactionsService.update(user.id, id, dto, getAuditContext(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete one of the authenticated user’s pending transactions' })
  @ApiParam({ name: 'id', description: 'Transaction UUID' })
  @ApiOkResponse({ description: 'Pending transaction deleted' })
  @ApiNotFoundResponse({ description: 'Transaction not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Only pending transactions can be deleted' })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.transactionsService.remove(user.id, id, getAuditContext(req));
  }
}
