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
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AppRequest, AuthenticatedUser } from '../../common/interfaces/app-request.interface';
import { getAuditContext } from '../../common/utils/audit-context.util';
import { RegisterWalletDto } from './dto/register-wallet.dto';
import { VerifyWalletDto } from './dto/verify-wallet.dto';
import { WalletsService } from './wallets.service';

@ApiTags('wallets')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid access token' })
@Controller('wallets')
export class WalletsController {
  constructor(private readonly walletsService: WalletsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Register a Stellar wallet address',
    description:
      'Registers an unverified Stellar public key for the authenticated user. The wallet stays unverified until the SEP-53 challenge is signed by the corresponding private key.',
  })
  @ApiCreatedResponse({ description: 'Wallet registered with verified=false' })
  @ApiBadRequestResponse({ description: 'Invalid Stellar public key or label' })
  @ApiConflictResponse({ description: 'Wallet address is already registered' })
  register(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RegisterWalletDto,
    @Req() req: AppRequest,
  ) {
    return this.walletsService.register(user.id, dto, getAuditContext(req));
  }

  @Get()
  @ApiOperation({ summary: 'List the authenticated user’s wallets' })
  @ApiOkResponse({ description: 'Wallets owned by the authenticated user' })
  list(@CurrentUser() user: AuthenticatedUser) {
    return this.walletsService.listForUser(user.id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one of the authenticated user’s wallets' })
  @ApiParam({ name: 'id', description: 'Wallet UUID' })
  @ApiOkResponse({ description: 'Wallet owned by the authenticated user' })
  @ApiNotFoundResponse({ description: 'Wallet not found for the authenticated user' })
  get(@CurrentUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.walletsService.findForUser(user.id, id);
  }

  @Post(':id/challenge')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a wallet ownership verification challenge',
    description:
      'Generates a single-use challenge message bound to the wallet address, network and authenticated user. Sign the UTF-8 message with the wallet’s Stellar private key using SEP-53 (Keypair.signMessage / wallet signMessage).',
  })
  @ApiParam({ name: 'id', description: 'Wallet UUID' })
  @ApiCreatedResponse({ description: 'Challenge message and expiry' })
  @ApiNotFoundResponse({ description: 'Wallet not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Wallet is already verified' })
  createChallenge(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AppRequest,
  ) {
    return this.walletsService.createChallenge(user.id, id, getAuditContext(req));
  }

  @Post(':id/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify wallet ownership with a SEP-53 signature',
    description:
      'Verifies the base64-encoded SEP-53 signature over the challenge message against the registered Stellar public key. On success the challenge is consumed and the wallet is marked verified.',
  })
  @ApiParam({ name: 'id', description: 'Wallet UUID' })
  @ApiOkResponse({ description: 'Wallet verified' })
  @ApiBadRequestResponse({ description: 'Invalid, expired, or already-used challenge/signature' })
  @ApiNotFoundResponse({ description: 'Wallet not found for the authenticated user' })
  @ApiConflictResponse({ description: 'Wallet is already verified' })
  verify(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: VerifyWalletDto,
    @Req() req: AppRequest,
  ) {
    return this.walletsService.verifyWallet(user.id, id, dto, getAuditContext(req));
  }
}
